# ZGAL for VS Code

Language support for `.zgal` files ([ZGAL](../../docs/zgal.md)):

- Highlighting: comments (`;` and `#| |#`), strings, numbers, `#t`/`#f`, `#:keyword` options,
  ZGAL's forms, types, built-in functions, stage variables and the standard library's names.
- Brackets, auto-closing pairs, comment toggling, and words that include `-`, `!`, `*` and
  `#:keywords` (but not dots, so `state.time` is two words).
- Snippets: `compute-material`, `graphics-material`, `graph` (a dispatch and a draw), `app` and
  `main`. In that order, they make a program that compiles.

- Problems: when a `.zgal` file is opened or saved, the compiler checks it
  (`racket -y dsl/zgal.rkt --check`) and its errors, in the file or in a file it imports, show in
  the Problems panel, each with its error id. They clear when the file checks.
- Go to definition and find references for the file's names and its imports' (functions,
  structs and fields, materials and their bindings and push constants, graphs' resources and
  nodes, apps' state; an import's path goes to the file), from the index the same check writes
  (`--index-out`; the reference documents it).
- Hover: for a name of the program, its kind, where it's declared, its definition's first line and
  the `;` comment directly above it; for ZGAL's forms, keywords and built-ins, the reference's
  text about them.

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

## Settings

- `zgal.compilerPath`: the compiler, `dsl/zgal.rkt` of a ZGAL checkout, absolute or relative to
  the workspace folder. Empty (the default): the nearest of `dsl/zgal.rkt`, `zgal/dsl/zgal.rkt`
  and `external/zgal/dsl/zgal.rkt` walking up from the file, checking every one at a level
  before the level above, so a project's pinned submodule wins over a checkout it sits in.
- `zgal.racketPath`: the `racket` executable, `racket` by default. VS Code started from the Dock
  uses your login shell's `PATH`; set this if Racket isn't on it.

The check runs on the saved file: unsaved changes are checked when saved (the compiler reads
files, not the editor's text). Checks are debounced, and a new check of a file stops the one in
flight. `racket -y` recompiles the compiler's stale compiled files (`compiled/*.zo`, after a pull)
before running, so the first check after one takes a few seconds; if they can't be rebuilt, one
message says to run `raco make`. A failure that isn't an error in the source (Racket missing, the
compiler crashing) is one message too, with details in the ZGAL output channel, never a Problem.

A compiler from before `--index-out` (a project's older `external/zgal` pin) rejects that switch:
the check is run again without it, and the runner remembers that until the compiler's file
changes. Its errors still show as Problems, but there's no index for definitions and references.

Checking a file runs code from the workspace (its compiler, and `zgal.racketPath`), so the
extension is disabled in Restricted Mode: trust the folder to use it.

## Go to definition, references and hover

They use the last index of a check that succeeded, so they work while the file has errors, as of
its last good save (positions shift until it checks again). An index covers the file and
everything it imports, so an imported file never checked itself still resolves; for each file the
freshest index covering it answers. Before the first good check, only the reference's hover works,
and the same goes for a compiler from before `--index-out` (see above).

The reference's text comes from `dsl/docs/zgal.scrbl` in the compiler's checkout, read when it
changes (`src/scribble.js` reads the subset of Scribble the reference uses). For a name, in order:
a section about it (`struct`: its grammar and first paragraph), an entry starting with it (`write!`,
`sample`, `#:push`), the grammar's forms headed by it with the prose naming it (`dispatch`), or any
prose naming it. If the source can't be read, `build/docs/zgal.txt` (`make docs`) stands in; a
grammar literal with no prose shows its name.

## Files

- `package.json`: the manifest (the language, grammar, snippets and settings it contributes).
- `src/extension.js`: the extension, connecting the modules below to VS Code's API.
- `src/discovery.js`, `src/runner.js`, `src/diagnostics.js`: finding the compiler, running
  checks, reading their output.
- `src/index-store.js`, `src/hover.js`: the checks' indexes and lookups in them, and hover text
  for the program's names.
- `src/scribble.js`, `src/reference-docs.js`: the reference's text for ZGAL's own names.

  These modules don't use VS Code's API, so a language server can reuse them.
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
`npm ci && npm test` here. They need Racket, as the snippets and test files are compiled
(`RACKET` names another executable). `test/fake-vscode.js` stands in for VS Code's API, so the
extension itself runs in the tests. The index tests use the compiler's golden index
(`dsl/tests/index/expected/dots.json`); the hover tests read a Scribble excerpt
(`test/fixtures/reference.scrbl`) and check the whole reference still reads, with text for nearly
every form. The grammar is
tokenized by VS Code's own engine, `vscode-textmate` on `vscode-oniguruma` (the only packages,
for the tests only). When the reference or the compiler gains a form, a built-in or a library
name, the grammar test fails until the grammar lists it.
