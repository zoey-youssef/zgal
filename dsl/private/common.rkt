#lang racket/base
;; Helpers the C++ and TypeScript backends share. Others live next to what they're about:
;; the main-option helpers in main.rkt, fresh-maker in lower.rkt, web-error in errors.rkt.

(require "ast.rkt"
         "builtins.rkt")

(provide lower-first
         computed-once?
         resolve)

;; s with its first letter lower case: a graph's name as the member or variable holding it
(define (lower-first s) (string-append (string-downcase (substring s 0 1)) (substring s 1)))

;; Whether an app computes a graph's input once, when it's created: parameters and paths
(define (computed-once? item)
  (or (g-parameter? item) (and (g-input? item) (eq? (g-input-kind item) 'path))))

;; The type a graph expression of type t takes where type `want` (or #f) is wanted: t, except that
;; an integer literal takes want, or int without one
(define (resolve t want)
  (if (equal? t literal-type) (or want (scalar-t 'int)) t))
