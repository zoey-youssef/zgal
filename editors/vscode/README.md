# ZGAL for VS Code

Language support for `.zgal` files ([ZGAL](../../docs/zgal.md)):

- Highlighting: comments (`;` and `#| |#`), strings, numbers, `#t`/`#f`, `#:keyword` options,
  ZGAL's forms, types, built-in functions, stage variables and the standard library's names.
- Brackets, auto-closing pairs, comment toggling, and words that include `-`, `!`, `*` and
  `#:keywords` (but not dots, so `state.time` is two words).
- Snippets: `compute-material`, `graphics-material`, `graph` (a dispatch and a draw), `app` and
  `main`. In that order, they make a program that compiles.

GLSL bodies (a material's `shaders` clause) are their own `.vert`/`.frag`/`.comp` files, so the
extension doesn't embed GLSL highlighting; use a GLSL extension for them.

## Installing it locally

The extension isn't published. Link this directory into VS Code's extensions and reload the
window (Developer: Reload Window):

```sh
ln -s <checkout>/editors/vscode ~/.vscode/extensions/zgal.zgal-local
```

where `<checkout>` is an absolute path to a ZGAL checkout (or to a project's `zgal` submodule). The
extension has no runtime dependencies and no build step: VS Code runs these files as they are.

## Files

- `package.json`: the manifest (the language, grammar and snippets it contributes).
- `language-configuration.json`: comments, brackets, pairs, words and indentation.
- `syntaxes/zgal.tmLanguage.json`: the TextMate grammar. Its name lists are the only copy: the
  tests check them against the reference's grammars (`#:literals` in `dsl/docs/zgal.scrbl`) and
  the compiler's built-ins, types, stage variables and standard library. A field, binding or
  parameter named like a form (`(count uint)`, `(color vec4)`) isn't highlighted as one; other
  names are keywords only in head position.
- `snippets/zgal.json`: the snippets.
- `test/`: the tests.

## Tests

`make test-editor` (in the repository; CI's `cpu` job runs it, and `make test` includes it), or
`npm ci && npm test` here. They need Racket, as the snippets are compiled. The grammar is
tokenized by VS Code's own engine, `vscode-textmate` on `vscode-oniguruma` (the only packages,
for the tests only). When the reference or the compiler gains a form, a built-in or a library
name, the grammar test fails until the grammar lists it.
