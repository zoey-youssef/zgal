#lang racket/base
;; Prints, as JSON, the names the compiler defines that the grammar lists, for grammar.test.js:
;; the built-in functions, types and stage variables, and the standard library's definitions.
(require json
         racket/list
         racket/path
         racket/runtime-path
         "../../../dsl/compile.rkt"
         "../../../dsl/private/builtins.rkt")

(define-runtime-path parse-module "../../../dsl/private/parse.rkt")
(define-runtime-path library "../../../dsl/lib")

;; builtin-types isn't exported: parse.rkt keeps it to itself
(dynamic-require parse-module #f)
(define builtin-types (eval 'builtin-types (module->namespace parse-module)))

(define library-definitions
  (for*/list ([f (in-list (sort (directory-list library #:build? #t) string<? #:key path->string))]
              #:when (equal? (path-get-extension f) #".zgal")
              [d (in-list (let-values ([(prog _) (compile-zgal f #:check-only? #t)])
                            (hash-ref (index-zgal f prog) 'definitions)))]
              #:when (and (eq? (hash-ref d 'container) (json-null))
                          (equal? (hash-ref d 'file) (path->string (simplify-path f)))))
    d))

(define (library-names kind)
  (for/list ([d (in-list library-definitions)] #:when (equal? (hash-ref d 'kind) kind))
    (hash-ref d 'name)))

(write-json
 (hasheq 'builtins (map symbol->string (builtin-names))
         'types (sort (hash-keys builtin-types) string<?)
         'stageVariables (sort (remove-duplicates (for*/list ([(_ vs) (in-hash stage-variables)] [n (in-hash-keys vs)]) n)) string<?)
         'library (hasheq 'functions (library-names "function")
                          'types (library-names "struct")
                          'constants (library-names "constant"))))
