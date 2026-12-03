#lang racket/base
;; The index (--index-out; dsl/private/index.rkt) of index/dots.zgal, which imports index/shared.zgal
;; (with two materials' same-named functions) and the standard library's color, and of the simple
;; example, compared with index/expected. Paths in the expected files are relative to the
;; repository. When the index changes on purpose,
;; regenerate them with
;;     ZGAL_UPDATE_GOLDEN=1 raco test dsl/tests/index-test.rkt
;; and review the difference.

(require json
         racket/file
         racket/list
         racket/port
         racket/string
         racket/system
         rackunit
         "../compile.rkt"
         "util.rkt")

(define repository (simplify-path (build-path tests-directory 'up 'up)))
(define index-directory (build-path tests-directory "index"))
(define expected-directory (build-path index-directory "expected"))

(define (index-of path)
  (define-values (prog _outputs) (compile-zgal path #:check-only? #t))
  (index-zgal path prog))

;; The index with its paths relative to the repository, so it doesn't depend on the checkout
(define (relative jsexpr)
  (define prefix (path->string (path->directory-path repository)))
  (let walk ([j jsexpr])
    (cond
      [(hash? j) (for/hasheq ([(k v) (in-hash j)]) (values k (walk v)))]
      [(list? j) (map walk j)]
      [(and (string? j) (string-prefix? j prefix)) (substring j (string-length prefix))]
      [else j])))

(define cases
  (list (cons (build-path index-directory "dots.zgal") "dots.json")
        (cons (build-path repository "examples" "simple" "simple.zgal") "simple.json")))

(define (definition index id) (list-ref (hash-ref index 'definitions) id))

;; The definition the reference at file:line:column resolves to
(define (resolve index file line column)
  (for/first ([r (in-list (hash-ref index 'references))]
              #:when (and (string-suffix? (hash-ref r 'file) file)
                          (= (hash-ref r 'line) line) (= (hash-ref r 'column) column)))
    (definition index (hash-ref r 'definition))))

(define (summary d)
  (and d (list (hash-ref d 'name) (hash-ref d 'kind)
               (last (string-split (hash-ref d 'file) "/")) (hash-ref d 'line))))

(module+ test
  (cond
    [(getenv "ZGAL_UPDATE_GOLDEN")
     (make-directory* expected-directory)
     (for ([c (in-list cases)])
       (call-with-output-file (build-path expected-directory (cdr c))
         (λ (out) (write-json (relative (index-of (car c))) out #:indent 1) (newline out))
         #:exists 'truncate/replace))
     (printf "Updated ~a index files\n" (length cases))]
    [else
     (for ([c (in-list cases)])
       (test-case (cdr c)
         (check-equal? (relative (index-of (car c)))
                       (call-with-input-file (build-path expected-directory (cdr c)) read-json))))])

  (define dots (index-of (build-path index-directory "dots.zgal")))
  (test-case "references across files"
    ;; (brighten tint 0.5): a function of the imported file, and the material's push constant
    (check-equal? (summary (resolve dots "dots.zgal" 16 23)) '("brighten" "function" "shared.zgal" 9))
    (check-equal? (summary (resolve dots "dots.zgal" 16 11)) '("srgbEncode" "function" "color.zgal" 4))
    (check-equal? (summary (resolve dots "dots.zgal" 16 32)) '("tint" "push-constant" "dots.zgal" 7))
    ;; The graph's material instance names the imported material and its push constants
    (check-equal? (summary (resolve dots "dots.zgal" 23 19)) '("Drift" "material" "shared.zgal" 13))
    (check-equal? (summary (resolve dots "dots.zgal" 23 39)) '("count" "push-constant" "shared.zgal" 18))
    (check-equal? (summary (resolve dots "dots.zgal" 23 45)) '("dotCount" "graph-parameter" "dots.zgal" 19))
    ;; Two materials' functions named f: each body's x is its own function's parameter
    (check-equal? (summary (resolve dots "shared.zgal" 32 8)) '("x" "parameter" "shared.zgal" 31))
    (check-equal? (summary (resolve dots "shared.zgal" 41 8)) '("x" "parameter" "shared.zgal" 40)))
  (test-case "apps' scopes"
    ;; (run Frame (dotCount dotCount) ...): the graph's parameter, then the app's
    (check-equal? (summary (resolve dots "dots.zgal" 35 6)) '("dotCount" "graph-parameter" "dots.zgal" 19))
    (check-equal? (summary (resolve dots "dots.zgal" 35 15)) '("dotCount" "app-parameter" "dots.zgal" 29))
    ;; state.paused and (with state #:paused ...) are the state's field
    (check-equal? (summary (resolve dots "dots.zgal" 33 59)) '("paused" "state-field" "dots.zgal" 32))
    (check-equal? (summary (resolve dots "dots.zgal" 33 41)) '("paused" "state-field" "dots.zgal" 32))
    ;; main's option sets the app's parameter
    (check-equal? (summary (resolve dots "dots.zgal" 41 11)) '("dotCount" "app-parameter" "dots.zgal" 29)))
  (test-case "imports"
    (check-equal? (for/list ([i (in-list (hash-ref dots 'imports))])
                    (list (hash-ref i 'line) (hash-ref i 'column) (hash-ref i 'length)
                          (last (string-split (hash-ref i 'target) "/"))))
                  '((2 9 5 "color.zgal") (3 9 13 "shared.zgal"))))

  ;; The command line writes it beside a check, and nothing for a file with errors
  (test-case "--index-out"
    (define racket (find-executable-path (find-system-path 'exec-file)))
    (define compiler (path->string (build-path repository "dsl" "zgal.rkt")))
    (define directory (make-temporary-directory))
    (define out (build-path directory "index.json"))
    (define (run file)
      (parameterize ([current-error-port (open-output-nowhere)])
        (system* (or racket (find-executable-path "racket")) compiler "--check" "--index-out" (path->string out) file)))
    (check-true (run (path->string (build-path index-directory "dots.zgal"))))
    (check-equal? (call-with-input-file out read-json) dots)
    (delete-file out)
    (define broken (build-path directory "broken.zgal"))
    (call-with-output-file broken (λ (o) (write-string "(struct Broken)\n" o)))
    (check-false (run (path->string broken)))
    (check-false (file-exists? out))
    (delete-directory/files directory)))
