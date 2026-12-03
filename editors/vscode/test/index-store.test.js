// Lookups in checks' indexes (src/index-store.js) and their hover text (src/hover.js), against the
// compiler's own golden index of dsl/tests/index/dots.zgal (which imports shared.zgal and color)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { IndexStore } = require('../src/index-store');
const { userHover, docComment } = require('../src/hover');
const { repository } = require('./helpers');

const fixtures = path.join(repository, 'dsl', 'tests', 'index');
const dots = path.join(fixtures, 'dots.zgal');
const shared = path.join(fixtures, 'shared.zgal');

// The golden index, with its repository-relative paths made absolute again
function golden(name) {
  const absolute = (j) =>
    Array.isArray(j)
      ? j.map(absolute)
      : j && typeof j === 'object'
        ? Object.fromEntries(Object.entries(j).map(([k, v]) => [k, absolute(v)]))
        : typeof j === 'string' && /^(dsl|examples)\//.test(j)
          ? path.join(repository, j)
          : j;
  return absolute(JSON.parse(fs.readFileSync(path.join(fixtures, 'expected', name), 'utf8')));
}

const summary = (d) => d && [d.name, d.kind, path.basename(d.file), d.line];

test('definitions across imports', () => {
  const store = new IndexStore();
  store.set(dots, golden('dots.json'));
  // (brighten tint 0.5) in dots.zgal: the imported function, and the material's push constant
  assert.deepEqual(summary(store.at(dots, 16, 23).definition), ['brighten', 'function', 'shared.zgal', 9]);
  assert.deepEqual(summary(store.at(dots, 16, 30).definition), ['brighten', 'function', 'shared.zgal', 9], 'the end of the name');
  assert.deepEqual(summary(store.at(dots, 16, 32).definition), ['tint', 'push-constant', 'dots.zgal', 7]);
  assert.equal(store.at(dots, 16, 32).kind, 'reference');
  assert.equal(store.at(dots, 7, 5).kind, 'definition');
  assert.equal(store.at(dots, 16, 1), null);
  const imported = store.at(dots, 3, 12);
  assert.equal(imported.kind, 'import');
  assert.equal(imported.target, shared);
  // shared.zgal itself, never checked, resolves through dots.zgal's index
  assert.ok(store.at(shared, 9, 21));
  assert.equal(store.at(path.join(fixtures, 'other.zgal'), 1, 1), null);
});

test('references in every file', () => {
  const store = new IndexStore();
  store.set(dots, golden('dots.json'));
  const brighten = store.at(dots, 16, 23).definition;
  const where = (list) => list.map((r) => `${path.basename(r.file)}:${r.line}:${r.column}`).sort();
  const uses = store.references(brighten);
  assert.ok(uses.some((r) => r.file === dots && r.line === 16 && r.column === 23));
  assert.ok(uses.every((r) => !(r.file === shared && r.line === 9)), 'not the declaration');
  assert.deepEqual(where(store.references(brighten, { includeDeclaration: true })), where([...uses, brighten]));
});

test('the freshest index answers for each file', () => {
  const store = new IndexStore();
  const old = golden('dots.json');
  store.set(dots, old);
  // shared.zgal checked later, with brighten moved down a line
  const moved = JSON.parse(JSON.stringify(old));
  moved.file = shared;
  for (const list of [moved.definitions, moved.references]) for (const e of list) if (e.file === shared) e.line += 1;
  store.set(shared, moved);
  const brighten = store.at(dots, 16, 23).definition;
  assert.equal(store.at(shared, 9, 21), null);
  assert.ok(store.at(shared, 10, 21));
  assert.ok(store.references(brighten, { includeDeclaration: true }).some((r) => r.file === shared && r.line === 10));
  store.delete(shared);
  assert.ok(store.at(shared, 9, 21));
  store.set(dots, { version: 2 });
  assert.ok(store.at(dots, 16, 23), 'an index of another version is ignored');
});

test('hover: the kind, first line and doc comment', () => {
  const store = new IndexStore();
  store.set(dots, golden('dots.json'));
  const readLines = (file) => fs.readFileSync(file, 'utf8').split('\n');
  assert.equal(docComment(['; one', ';; two', '(define x 1)'], 3), 'one\ntwo');
  assert.equal(docComment(['(a)', '(define x 1)'], 2), '');
  assert.equal(
    userHover(store.at(dots, 16, 23), readLines, { from: dots }),
    '```zgal\n(define (brighten [c : vec3] [amount : float]) : vec3\n```\n\n*function* in shared.zgal\n\nBrightens a colour',
  );
  assert.equal(
    userHover(store.at(dots, 16, 32), readLines, { from: dots }),
    '```zgal\n(tint vec3))\n```\n\n*push-constant* of Show',
  );
  assert.match(userHover(store.at(dots, 3, 12), readLines), /^`import` shared\.zgal/);
});
