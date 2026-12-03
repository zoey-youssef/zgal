#lang scribble/manual
@(require "helpers.rkt")

@title{Excerpt}

@; -----------------------------------------------------------------------------------------------
@section[#:tag "language"]{The language}

@subsection{@racket[struct]}

@racketgrammar[#:literals (struct) struct-form (struct Name (field type) ...+)]

Declares a struct for buffers, with the @tt{std430} layout. Fields are @racket[(name type)]
pairs; braces {like these} stay as text.

@(zgal-example "(struct A (x float))" #:show '())

Not the first paragraph.

@subsection[#:tag "effects"]{Effects}

@itemlist[
 @item{@racket[(write! place value)] writes a buffer binding: e.g.
       @racket[(write! (at particles i) p)] (@secref["language"]).}
 @item{@racket[(barrier!)] waits; @racket[(buffer-barrier!)] also makes writes visible.}
]

@tabular[
 #:sep (hspace 2)
 (list
  (list @bold{Form} @bold{Value})
  (list @tt{(sample t s uv)} @tt{vec4} "a texture's color"))]

@section[#:tag "graphs"]{Graphs}

@racketgrammar*[
 #:literals (graph dispatch draw none)
 [graph-form (graph Name graph-item ...)]
 [graph-item (dispatch name material #:cull none)
             (draw name target material count)]]

A @racket[graph] declares a render graph. Its @racket[dispatch] runs a compute material, and
@tt{#:push ((field expression) ...)} gives push constants.

@itemlist[@item{@tt{#:invocations (x [y [z]])}: the invocations each dispatch covers.}]
