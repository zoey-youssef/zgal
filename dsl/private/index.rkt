#lang racket/base
;; The index of a checked file, for editors: every definition of a name (where the name is, its kind
;; and what declares it) and every reference to one, across the file and the files it imports. It
;; reads the forms the parser checked, so it only describes a file that compiles, and it changes no
;; output. zgal.rkt's --index-out writes it as JSON (see the reference's command line).
;;
;; Names are resolved as the language scopes them: top-level declarations everywhere; a material's
;; bindings, push constants, varyings, outputs, shared variables, functions and its vertex format's
;; attributes in the material; a graph's items and nodes in the graph (and in an app's run clauses
;; and read and streamed events naming it); an app's parameters, externs and state fields in the
;; app and its main; a function's parameters in the function; a loop's variables in the loop. Local
;; let* bindings, event values and struct fields read through dots (p.position) aren't indexed.

(require racket/list
         racket/match
         racket/string
         (except-in "ast.rkt" app)   ; match's app pattern
         "errors.rkt")

(provide program-index)

;; A definition: id (its index in the list), name, kind (a string, e.g. "material", "binding"),
;; container (the name of the declaration holding it, or #f), and where the name is
(struct def (id name kind container loc length) #:transparent)
;; A reference: the definition's id, and where the name is
(struct ref (def loc length) #:transparent)

(define callable-kinds '("function" "glsl-function" "material-function" "struct" "extern"))

;; Graph items and nodes, by the head of the form declaring them: the name is the item's second
;; element
(define graph-item-heads
  '(parameter input import-image import-images image-file buffer-file stream-buffer model
    import-buffer upload constant sampler uniform image buffer target material
    dispatch draw-meshes draw readback cpu copy clear extern reduce inclusive-scan exclusive-scan sort))
;; A model's options naming the resources it gives
(define model-resource-options '(#:base-colors #:base-color-factors #:draws #:bounds))

(define (absolute source)
  (path->string (simplify-path (path->complete-path source))))

(define (stx-key stx)
  (define l (stx->loc stx))
  (list (absolute (loc-source l)) (loc-line l) (loc-column l)))

(define (symbol-stx? stx) (symbol? (syntax-e stx)))
(define (stx-name stx) (symbol->string (syntax-e stx)))
(define (items-of stx) (or (syntax->list stx) '()))
(define (head-of stx)
  (define items (syntax->list stx))
  (and items (pair? items) (symbol-stx? (car items)) (syntax-e (car items))))

;; forms: the file's forms with its imports expanded (parse.rkt's expand-imports); imports: (cons
;; the import form's target syntax, the imported file's complete path) for each import read; prog:
;; the checked program. Returns a jsexpr.
(define (program-index source forms imports prog)
  (define defs '())                     ; newest first
  (define def-keys (make-hash))         ; stx-key of a defining name -> #t
  (define next-id 0)
  ;; Scopes: hashes of name -> def. Top-level, and per declaration (keyed by kind and name)
  (define top (make-hash))
  (define scopes (make-hash))           ; (cons kind name) -> hash
  (define (scope-of kind name) (hash-ref! scopes (cons kind name) make-hash))
  ;; A function's parameters: keyed by its owner as well, since materials (and apps' externs) may
  ;; each have a function of the same name. owner is (cons 'material name), (cons 'app name), or #f
  ;; at the top level
  (define (function-scope owner f) (scope-of 'function (cons owner (stx-name f))))

  (define (add-def! scope name-stx kind container)
    (define name (stx-name name-stx))
    (define d (def next-id name kind container (stx->loc name-stx) (string-length name)))
    (set! next-id (add1 next-id))
    (set! defs (cons d defs))
    (hash-set! def-keys (stx-key name-stx) #t)
    (hash-set! scope name d)
    d)

  ;; Graphs' item and node names, as checked: only those are definitions
  (define checked-graph-names
    (for/hash ([g (in-list (program-graphs prog))])
      (values (graph-name g)
              (append (map graph-item-name (graph-items g)) (map g-node-name (graph-nodes g))))))
  ;; Graph material instances' materials: (cons graph instance) -> material name
  (define instance-materials (make-hash))
  ;; The graphs each app runs
  (define app-graphs (make-hash))

  ;; --- Definitions
  (define (fields! scope stxs kind container)
    (for ([f (in-list stxs)])
      (define items (items-of f))
      (when (and (pair? items) (symbol-stx? (car items)))
        (add-def! scope (car items) kind container))))

  (define (parameters! scope params container)
    ;; [name : type]
    (for ([p (in-list params)])
      (define items (items-of p))
      (when (and (pair? items) (symbol-stx? (car items)))
        (add-def! scope (car items) "parameter" container))))

  (define (define-form! form scope function-kind container owner)
    (match (items-of form)
      [(list* _ (app items-of (list* name-stx params)) _)
       #:when (symbol-stx? name-stx)
       (add-def! scope name-stx function-kind container)
       (parameters! (function-scope owner name-stx) params (stx-name name-stx))]
      [(list _ name-stx _) #:when (symbol-stx? name-stx)
       (add-def! scope name-stx "constant" container)]
      [_ (void)]))

  (define (material! form)
    (match (items-of form)
      [(list* _ name-stx clauses)
       (define name (stx-name name-stx))
       (add-def! top name-stx "material" #f)
       (define scope (scope-of 'material name))
       (for ([c (in-list clauses)])
         (define rest (if (pair? (items-of c)) (cdr (items-of c)) '()))
         (case (head-of c)
           [(bindings) (fields! scope rest "binding" name)]
           [(push) (fields! scope rest "push-constant" name)]
           [(varyings) (fields! scope rest "varying" name)]
           [(outputs) (fields! scope rest "output" name)]
           [(shared) (fields! scope rest "shared" name)]
           [(define) (define-form! c scope "material-function" name (cons 'material name))]
           [else (void)]))]
      [_ (void)]))

  (define (graph! form)
    (match (items-of form)
      [(list* _ name-stx items)
       (define name (stx-name name-stx))
       (add-def! top name-stx "graph" #f)
       (define scope (scope-of 'graph name))
       (define checked (hash-ref checked-graph-names name '()))
       (let walk ([items items])
         (for ([item (in-list items)])
           (define head (head-of item))
           (define parts (items-of item))
           (cond
             [(eq? head 'for)
              (match parts
                [(list* _ clauses body)
                 (define loop-scope (scope-of 'loop (stx-key item)))
                 (for ([c (in-list (items-of clauses))])
                   (define cs (items-of c))
                   (when (and (pair? cs) (symbol-stx? (car cs)))
                     (add-def! loop-scope (car cs) "loop-variable" name)))
                 (walk body)]
                [_ (void)])]
             [(and (memq head graph-item-heads) (>= (length parts) 2) (symbol-stx? (cadr parts))
                   (member (stx-name (cadr parts)) checked))
              (add-def! scope (cadr parts) (if (eq? head (quote parameter)) "graph-parameter" (symbol->string head)) name)
              (when (and (eq? head 'material) (>= (length parts) 3) (symbol-stx? (caddr parts)))
                (hash-set! instance-materials (cons name (stx-name (cadr parts))) (stx-name (caddr parts))))
              (when (eq? head 'model)
                (let loop ([ps (cddr parts)])
                  (match ps
                    [(list* k v more)
                     (when (and (memq (syntax-e k) model-resource-options) (symbol-stx? v)
                                (member (stx-name v) checked))
                       (add-def! scope v "model-resource" name))
                     (loop (cdr ps))]
                    [_ (void)])))])))]
      [_ (void)]))

  (define (app! form)
    (match (items-of form)
      [(list* _ name-stx clauses)
       (define name (stx-name name-stx))
       (add-def! top name-stx "app" #f)
       (define scope (scope-of 'app name))
       (for ([c (in-list clauses)])
         (define parts (items-of c))
         (case (head-of c)
           [(parameter) (when (and (>= (length parts) 2) (symbol-stx? (cadr parts)))
                          (add-def! scope (cadr parts) "app-parameter" name))]
           [(extern) (match parts
                       [(list* _ (app items-of (list* f params)) _) #:when (symbol-stx? f)
                        (add-def! scope f "extern" name)
                        (parameters! (function-scope (cons 'app name) f) params (stx-name f))]
                       [_ (void)])]
           [(state) (fields! scope (cdr parts) "state-field" name)]
           [(run) (when (and (>= (length parts) 2) (symbol-stx? (cadr parts)))
                    (hash-update! app-graphs name (λ (gs) (append gs (list (stx-name (cadr parts))))) '()))]
           [else (void)]))]
      [_ (void)]))

  (for ([form (in-list forms)])
    (define parts (items-of form))
    (case (head-of form)
      [(struct)
       (when (and (>= (length parts) 2) (symbol-stx? (cadr parts)))
         (define name (stx-name (cadr parts)))
         (add-def! top (cadr parts) "struct" #f)
         (fields! (scope-of 'struct name) (cddr parts) "field" name))]
      [(vertex-format)
       (when (and (>= (length parts) 2) (symbol-stx? (cadr parts)))
         (define name (stx-name (cadr parts)))
         (add-def! top (cadr parts) "vertex-format" #f)
         (fields! (scope-of 'vertex-format name) (cddr parts) "attribute" name))]
      [(define) (define-form! form top "function" #f #f)]
      [(extern-glsl)
       (for ([signature (in-list (if (>= (length parts) 2) (cddr parts) '()))])
         (match (items-of signature)
           [(list* (app items-of (list* f params)) _) #:when (symbol-stx? f)
            (add-def! top f "glsl-function" #f)
            (parameters! (function-scope #f f) params (stx-name f))]
           [_ (void)]))]
      [(graphics-material compute-material) (material! form)]
      [(graph) (graph! form)]
      [(app) (app! form)]
      [else (void)]))

  ;; --- References
  (define refs '())
  (define (lookup name chain)
    (for/or ([s (in-list chain)]) (hash-ref s name #f)))
  (define (add-ref! d stx offset len)
    (define l (stx->loc stx))
    (set! refs (cons (ref (def-id d) (loc (loc-source l) (loc-line l) (+ (loc-column l) offset)) len) refs)))

  ;; A name, maybe dotted (state.yaw, scene.lightDirection): its first part, and for state a field
  (define (resolve! stx chain #:head? [head? #f] #:app [app-name #f])
    (unless (hash-ref def-keys (stx-key stx) #f)
      (define parts (string-split (stx-name stx) "." #:trim? #f))
      (define base (first parts))
      (cond
        [(and app-name (string=? base "state") (>= (length parts) 2))
         (define d (hash-ref (scope-of 'app app-name) (second parts) #f))
         (when (and d (string=? (def-kind d) "state-field"))
           (add-ref! d stx (add1 (string-length base)) (string-length (second parts))))]
        [(string=? base "") (void)]
        [else
         (define d (lookup base chain))
         (when (and d (or (not head?) (member (def-kind d) callable-kinds)))
           (add-ref! d stx 0 (string-length base)))])))

  ;; Walks any syntax, resolving names in chain. app-name: the app whose state `state` is.
  (define (walk stx chain #:app [app-name #f])
    (cond
      [(symbol-stx? stx) (resolve! stx chain #:app app-name)]
      [(syntax->list stx)
       => (λ (items)
            (cond
              [(null? items) (void)]
              ;; (with state #:field value ...): the keywords are the state's fields
              [(and app-name (eq? (head-of stx) 'with) (>= (length items) 2)
                    (eq? (syntax-e (cadr items)) 'state))
               (for ([i (in-list (cddr items))])
                 (define k (syntax-e i))
                 (cond
                   [(keyword? k)
                    (define field-name (keyword->string k))
                    (define d (hash-ref (scope-of 'app app-name) field-name #f))
                    (when (and d (string=? (def-kind d) "state-field"))
                      (add-ref! d i 2 (string-length field-name)))]
                   [else (walk i chain #:app app-name)]))]
              ;; (results #:name value ...): the keywords are varyings and outputs
              [(eq? (head-of stx) 'results)
               (for ([i (in-list (cdr items))])
                 (define k (syntax-e i))
                 (cond
                   [(keyword? k)
                    (define d (lookup (keyword->string k) chain))
                    (when (and d (member (def-kind d) '("varying" "output")))
                      (add-ref! d i 2 (string-length (keyword->string k))))]
                   [else (walk i chain #:app app-name)]))]
              [else
               (when (symbol-stx? (car items))
                 (resolve! (car items) chain #:head? #t #:app app-name))
               (unless (symbol-stx? (car items)) (walk (car items) chain #:app app-name))
               (for ([i (in-list (cdr items))] [previous (in-list items)])
                 ;; A keyword option's list is data, e.g. #:invocations (count): no call
                 (if (and (keyword? (syntax-e previous)) (syntax->list i))
                     (for ([e (in-list (syntax->list i))]) (walk e chain #:app app-name))
                     (walk i chain #:app app-name)))]))]
      [else (void)]))

  ;; A keyword option's value: a list of it is data, e.g. #:invocations (count), not a call
  (define (walk-data v chain)
    (if (syntax->list v)
        (for ([e (in-list (syntax->list v))]) (walk e chain))
        (walk v chain)))

  ;; ((name expression) ...) pairs whose names are in another scope (a material's push constants)
  (define (walk-pairs pairs name-scope chain)
    (for ([p (in-list (items-of pairs))])
      (match (items-of p)
        [(list* n rest) #:when (symbol-stx? n)
         (when name-scope (resolve! n (list name-scope)))
         (for ([e (in-list rest)]) (walk e chain))]
        [_ (walk p chain)])))

  (define (walk-material form)
    (match (items-of form)
      [(list* _ name-stx clauses)
       (define name (stx-name name-stx))
       (define scope (scope-of 'material name))
       ;; Its vertex format's attributes are names in its shaders
       (define attributes
         (or (for/or ([c (in-list clauses)])
               (and (eq? (head-of c) 'vertex-input)
                    (let ([ps (items-of c)])
                      (and (>= (length ps) 2) (symbol-stx? (cadr ps))
                           (hash-ref scopes (cons 'vertex-format (stx-name (cadr ps))) #f)))))
             (make-hash)))
       (for ([c (in-list clauses)])
         (define parts (items-of c))
         (case (head-of c)
           [(define)
            (match parts
              [(list* _ (app items-of (list* f _)) body)
               (walk-define-body f parts (list (function-scope (cons 'material name) f) scope attributes top))]
              [_ (void)])]
           [else (for ([p (in-list (if (pair? parts) (cdr parts) '()))])
                   (walk p (list scope attributes top)))]))]
      [_ (void)]))

  ;; A function's parameter types, result type and body
  (define (walk-define-body f parts chain)
    (for ([p (in-list (cdr (items-of (cadr parts))))])
      (walk p chain))
    (for ([p (in-list (cddr parts))]) (walk p chain)))

  (define (walk-graph form)
    (match (items-of form)
      [(list* _ name-stx items)
       (define name (stx-name name-stx))
       (define scope (scope-of 'graph name))
       (define (material-scope-of instance-stx)
         (and (symbol-stx? instance-stx)
              (let ([m (hash-ref instance-materials (cons name (stx-name instance-stx)) #f)])
                (and m (hash-ref scopes (cons 'material m) #f)))))
       (let loop ([items items] [chain (list scope top)])
         (for ([item (in-list items)])
           (define head (head-of item))
           (define parts (items-of item))
           (cond
             [(eq? head 'for)
              (match parts
                [(list* _ clauses body)
                 (define inner (cons (scope-of 'loop (stx-key item)) chain))
                 (for ([c (in-list (items-of clauses))])
                   (for ([e (in-list (cdr (items-of c)))]) (walk e chain)))
                 (loop body inner)]
                [_ (void)])]
             [(eq? head 'material)
              (define m (and (>= (length parts) 3) (symbol-stx? (caddr parts))
                             (hash-ref scopes (cons 'material (stx-name (caddr parts))) #f)))
              (for ([p (in-list (cdr parts))]) (when (symbol-stx? p) (resolve! p chain)))
              ;; Bindings given by name, (binding resource), and #:push's push constants
              (let options ([ps (if (>= (length parts) 3) (cdddr parts) '())])
                (match ps
                  ['() (void)]
                  [(list* k v more) #:when (eq? (syntax-e k) '#:push)
                   (walk-pairs v m chain) (options more)]
                  [(list* k v more) #:when (keyword? (syntax-e k))
                   (walk-data v chain) (options more)]
                  [(list* p more)
                   (match (items-of p)
                     [(list n r ...) #:when (and (symbol-stx? n) (not (keyword? (syntax-e n))) m (hash-ref m (stx-name n) #f))
                      (resolve! n (list m))
                      (for ([e (in-list r)]) (walk e chain))]
                     [_ (walk p chain)])
                   (options more)]))]
             [(memq head '(dispatch draw draw-meshes))
              ;; The material instance: dispatch's third element, draws' fourth (draw-meshes': fifth)
              (define instance
                (case head
                  [(dispatch) (and (>= (length parts) 3) (caddr parts))]
                  [(draw) (and (>= (length parts) 4) (cadddr parts))]
                  [(draw-meshes) (and (>= (length parts) 5) (list-ref parts 4))]))
              (define m (and instance (material-scope-of instance)))
              (let options ([ps (cdr parts)])
                (match ps
                  ['() (void)]
                  [(list* k v more) #:when (eq? (syntax-e k) '#:push)
                   (walk-pairs v m chain) (options more)]
                  [(list* k v more) #:when (keyword? (syntax-e k))
                   (walk-data v chain) (options more)]
                  [(list* p more) (walk p chain) (options more)]))]
             [else (for ([p (in-list (if (pair? parts) (cdr parts) '()))]) (walk p chain))])))]
      [_ (void)]))

  (define (walk-app form)
    (match (items-of form)
      [(list* _ name-stx clauses)
       (define name (stx-name name-stx))
       (define scope (scope-of 'app name))
       (define chain (list scope top))
       (for ([c (in-list clauses)])
         (define parts (items-of c))
         (case (head-of c)
           [(run)
            (match parts
              [(list* _ graph-stx rest)
               (resolve! graph-stx chain)
               (define g (and (symbol-stx? graph-stx) (hash-ref scopes (cons 'graph (stx-name graph-stx)) #f)))
               (let options ([ps rest])
                 (match ps
                   ['() (void)]
                   [(list* k v more) #:when (eq? (syntax-e k) '#:enabled)
                    (walk-pairs v g chain) (options more)]
                   [(list* k v more) #:when (keyword? (syntax-e k))
                    (walk v chain #:app name) (options more)]
                   [(list* p more)
                    (match (items-of p)
                      [(list* n r) #:when (symbol-stx? n)
                       (when g (resolve! n (list g)))
                       (for ([e (in-list r)]) (walk e chain #:app name))]
                      [_ (walk p chain #:app name)])
                    (options more)]))]
              [_ (void)])]
           [(on)
            (match parts
              [(list* _ event body)
               ;; A read or streamed event names a node or stream buffer of a graph the app runs
               (define graphs (for/list ([g (in-list (hash-ref app-graphs name '()))])
                                (scope-of 'graph g)))
               (match (items-of event)
                 [(list* (app syntax-e (or 'read 'streamed)) target _) #:when (symbol-stx? target)
                  (resolve! target graphs)]
                 [_ (void)])
               (for ([b (in-list body)]) (walk b chain #:app name))]
              [_ (void)])]
           [(extern)
            (match parts
              [(list* _ (app items-of (list* f _)) _) (walk-define-body f parts chain)]
              [_ (void)])]
           [else (for ([p (in-list (if (pair? parts) (cdr parts) '()))]) (walk p chain #:app name))]))]
      [_ (void)]))

  (define (walk-main form)
    (match (items-of form)
      [(list* _ app-stx clauses)
       (resolve! app-stx (list top))
       (define app-name (and (symbol-stx? app-stx) (stx-name app-stx)))
       (define app-scope (and app-name (hash-ref scopes (cons 'app app-name) #f)))
       (define graphs (for/list ([g (in-list (hash-ref app-graphs app-name '()))]) (scope-of 'graph g)))
       (for ([c (in-list clauses)])
         (define parts (items-of c))
         (define chain (append (if app-scope (list app-scope) '()) (if (eq? (head-of c) 'capture) graphs '()) (list top)))
         (for ([p (in-list (if (pair? parts) (cdr parts) '()))]) (walk p chain)))]
      [_ (void)]))

  (for ([form (in-list forms)])
    (define parts (items-of form))
    (case (head-of form)
      [(struct vertex-format)
       (for ([f (in-list (if (>= (length parts) 2) (cddr parts) '()))])
         (for ([p (in-list (cdr (items-of f)))]) (walk p (list top))))]
      [(define)
       (match parts
         [(list* _ (app items-of (list* f _)) _) #:when (symbol-stx? f)
          (walk-define-body f parts (list (function-scope #f f) top))]
         [(list _ _ e) (walk e (list top))]
         [_ (void)])]
      [(extern-glsl)
       (for ([signature (in-list (if (>= (length parts) 2) (cddr parts) '()))])
         (for ([p (in-list (cdr (items-of signature)))]) (walk p (list top)))
         (match (items-of signature)
           [(list* (app items-of (list* _ params)) _) (for ([p (in-list params)]) (walk p (list top)))]
           [_ (void)]))]
      [(graphics-material compute-material) (walk-material form)]
      [(graph) (walk-graph form)]
      [(app) (walk-app form)]
      [(main) (walk-main form)]
      [else (void)]))

  (define (where l len)
    (hasheq 'file (absolute (loc-source l)) 'line (loc-line l) 'column (loc-column l) 'length len))
  (hasheq 'version 1
          'file (absolute source)
          'definitions
          (for/list ([d (in-list (reverse defs))])
            (hash-set* (where (def-loc d) (def-length d))
                       'id (def-id d) 'name (def-name d) 'kind (def-kind d)
                       'container (or (def-container d) 'null)))
          'references
          (for/list ([r (in-list (remove-duplicates (reverse refs)))])
            (hash-set (where (ref-loc r) (ref-length r)) 'definition (ref-def r)))
          'imports
          (for/list ([i (in-list imports)])
            (define target-stx (car i))
            (define text (let ([d (syntax-e target-stx)]) (if (symbol? d) (symbol->string d) (format "~s" d))))
            (hash-set (where (stx->loc target-stx) (string-length text)) 'target (absolute (cdr i))))))

