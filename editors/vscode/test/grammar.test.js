// The TextMate grammar: scopes on a fixture, tokenized by VS Code's own engine (vscode-textmate on
// vscode-oniguruma), and its name lists against the reference's #:literals and the compiler's names
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vsctm = require('vscode-textmate');
const oniguruma = require('vscode-oniguruma');
const { extensionDirectory, repository, getCompilerNames } = require('./helpers');

const grammarPath = path.join(extensionDirectory, 'syntaxes', 'zgal.tmLanguage.json');
const grammarJson = JSON.parse(fs.readFileSync(grammarPath, 'utf8'));

async function loadGrammar() {
  const wasm = fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm'));
  await oniguruma.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const registry = new vsctm.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (patterns) => new oniguruma.OnigScanner(patterns),
      createOnigString: (s) => new oniguruma.OnigString(s),
    }),
    loadGrammar: async (scopeName) =>
      scopeName === 'source.zgal' ? vsctm.parseRawGrammar(fs.readFileSync(grammarPath, 'utf8'), grammarPath) : null,
  });
  return registry.loadGrammar('source.zgal');
}

// Every token of the text: { line (from 1), text, scopes }
function tokenize(grammar, text) {
  const tokens = [];
  let state = vsctm.INITIAL;
  text.split('\n').forEach((line, i) => {
    const r = grammar.tokenizeLine(line, state);
    for (const t of r.tokens) tokens.push({ line: i + 1, text: line.slice(t.startIndex, t.endIndex), scopes: t.scopes });
    state = r.ruleStack;
  });
  return tokens;
}

// The innermost scope of the token that is exactly `text` on the line (the nth such token)
function scopeOf(tokens, line, text, nth = 0) {
  const matches = tokens.filter((t) => t.line === line && t.text === text);
  assert.ok(matches[nth], `no token ${JSON.stringify(text)} on line ${line}: ${JSON.stringify(tokens.filter((t) => t.line === line).map((t) => t.text))}`);
  return matches[nth].scopes[matches[nth].scopes.length - 1];
}

// The names a grammar pattern's alternation lists, by the pattern's scope name
function namesOf(scope) {
  const pattern = [...Object.values(grammarJson.repository)].flatMap((r) => r.patterns || []).find((p) => p.name === scope);
  assert.ok(pattern, `no pattern named ${scope}`);
  const m = /\(\?:([^()]*(?:\([^)]*\)[^()]*)*)\)\(\?=/.exec(pattern.match);
  return m[1].split('|').map((n) => n.replace(/\\(.)/g, '$1'));
}

test('scopes on the fixture', async () => {
  const grammar = await loadGrammar();
  const tokens = tokenize(grammar, fs.readFileSync(path.join(__dirname, 'fixtures', 'grammar.zgal'), 'utf8'));
  const expect = (line, text, scope, nth) => assert.equal(scopeOf(tokens, line, text, nth), scope, `${text} on line ${line}`);

  expect(1, ';; A line comment', 'comment.line.semicolon.zgal');
  expect(2, ' still in it ', 'comment.block.zgal');
  expect(2, '|#', 'punctuation.definition.comment.end.zgal', 1);
  expect(3, 'import', 'keyword.declaration.zgal');
  expect(3, 'random', 'entity.name.namespace.zgal');
  expect(4, 'shared.zgal', 'string.quoted.double.zgal');
  expect(6, 'struct', 'keyword.declaration.zgal');
  expect(6, 'Light', 'entity.name.type.zgal');
  expect(7, 'vec3', 'storage.type.zgal');
  expect(7, 'direction', 'variable.other.member.zgal');
  expect(8, 'count', 'variable.other.member.zgal'); // A field named like a form isn't a keyword
  expect(17, 'float', 'storage.type.zgal');
  expect(10, 'scale', 'variable.other.constant.zgal');
  expect(10, '2.5', 'constant.numeric.zgal');
  expect(11, 'brighten', 'entity.name.function.zgal');
  expect(11, ':', 'punctuation.separator.type.zgal');
  expect(12, '*', 'keyword.operator.zgal');
  expect(14, 'compute-material', 'keyword.declaration.zgal');
  expect(15, 'workgroup', 'keyword.control.zgal');
  expect(17, 'buffer', 'variable.other.member.zgal'); // A binding named like a form
  expect(17, 'buffer-array', 'keyword.control.zgal');
  expect(19, 'let*', 'keyword.control.zgal');
  expect(19, 'globalInvocationId', 'variable.language.zgal');
  expect(21, 'write!', 'keyword.control.effect.zgal');
  expect(21, 'max', 'support.function.builtin.zgal');
  expect(21, 'unitFloat', 'support.function.library.zgal');
  expect(21, 'PI', 'support.constant.library.zgal');
  expect(24, 'parameter', 'keyword.control.zgal');
  expect(25, '#:frames', 'constant.other.keyword.zgal');
  expect(25, ' per-frame ', 'source.zgal'); // A form's name as a value isn't a keyword
  expect(25, 'image', 'keyword.control.zgal');
  expect(26, 'dispatch', 'keyword.control.zgal');
  expect(27, 'draw', 'keyword.control.zgal');
  expect(27, '3', 'constant.numeric.zgal');
  expect(29, 'main', 'keyword.declaration.zgal');
  expect(30, '\\"', 'constant.character.escape.zgal');
  expect(31, '1/30', 'constant.numeric.zgal');
  expect(32, '#t', 'constant.language.boolean.zgal');
  expect(35, 'per-frame', 'keyword.control.zgal'); // Forms taking a type aren't fields
  expect(36, 'extern', 'keyword.control.zgal');
  expect(36, 'uint', 'storage.type.zgal');
});

// The reference's grammars' #:literals: every one is in one of the grammar's lists
test('every form the reference lists', () => {
  const scrbl = fs.readFileSync(path.join(repository, 'dsl', 'docs', 'zgal.scrbl'), 'utf8');
  const literals = new Set([...scrbl.matchAll(/#:literals\s*\(([^)]*)\)/g)].flatMap((m) => m[1].split(/\s+/).filter(Boolean)));
  literals.delete(':');
  const listed = new Set(['keyword.declaration.zgal', 'keyword.control.zgal', 'keyword.operator.zgal', 'storage.type.zgal'].flatMap(namesOf));
  assert.deepEqual([...literals].filter((n) => !listed.has(n)), []);
});

test("the compiler's built-in functions, types and stage variables, and the standard library", () => {
  const names = getCompilerNames();
  const sorted = (a) => [...a].sort();
  assert.deepEqual(sorted(namesOf('support.function.builtin.zgal')), sorted(names.builtins));
  assert.deepEqual(sorted(namesOf('storage.type.zgal')), sorted(names.types));
  assert.deepEqual(sorted(namesOf('variable.language.zgal')), sorted(names.stageVariables));
  assert.deepEqual(sorted(namesOf('support.function.library.zgal')), sorted(names.library.functions));
  assert.deepEqual(sorted(namesOf('support.type.library.zgal')), sorted(names.library.types));
  assert.deepEqual(sorted(namesOf('support.constant.library.zgal')), sorted(names.library.constants));
});
