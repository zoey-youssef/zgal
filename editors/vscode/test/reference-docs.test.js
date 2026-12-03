// Hover docs from the reference (src/scribble.js, src/reference-docs.js): an excerpt, the plain
// text copy, and the real dsl/docs/zgal.scrbl
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ScribbleDocs, TextDocs, ReferenceDocs } = require('../src/reference-docs');
const scribble = require('../src/scribble');
const { repository } = require('./helpers');

const excerpt = fs.readFileSync(path.join(__dirname, 'fixtures', 'reference.scrbl'), 'utf8');
const docs = new ScribbleDocs(excerpt);

test('a section about the form: its grammar and first paragraph', () => {
  assert.equal(
    docs.lookup('struct'),
    '```zgal\nstruct-form = (struct Name (field type) ...+)\n```\n\n' +
      'Declares a struct for buffers, with the `std430` layout. Fields are `(name type)` pairs; braces {like these} stay as text.' +
      '\n\n*ZGAL reference: struct*',
  );
});

test('an entry starting with it, with cross-references', () => {
  assert.equal(
    docs.lookup('write!'),
    '`(write! place value)` writes a buffer binding: e.g. `(write! (at particles i) p)` (*The language*).\n\n*ZGAL reference: Effects*',
  );
  assert.match(docs.lookup('buffer-barrier!'), /^`\(barrier!\)` waits/);
  assert.equal(docs.lookup('sample'), "`(sample t s uv)`: `vec4`, a texture's color\n\n*ZGAL reference: Effects*");
  assert.match(docs.lookup('#:invocations'), /^`#:invocations \(x \[y \[z\]\]\)`: the invocations/);
});

test('a grammar form: its alternatives and the prose naming it', () => {
  assert.equal(
    docs.lookup('dispatch'),
    '```zgal\n(dispatch name material #:cull none)\n```\n\n' +
      'A `graph` declares a render graph. Its `dispatch` runs a compute material, and `#:push ((field expression) ...)` gives push constants.' +
      '\n\n*ZGAL reference: Graphs*',
  );
  assert.match(docs.lookup('graph'), /^```zgal\n\(graph Name graph-item \.\.\.\)\n```/);
  // A literal with no form or prose of its own: its name
  assert.equal(docs.lookup('none'), '`none`: a ZGAL form');
  assert.equal(docs.lookup('flaot'), null);
});

test('comments and computed expressions are left out', () => {
  const { sections } = scribble.structure(scribble.read(excerpt));
  const text = sections.flatMap((s) => s.blocks.filter((b) => b.nodes).map((b) => scribble.markdown(b.nodes))).join('\n');
  assert.doesNotMatch(text, /-----|zgal-example|require/);
  assert.throws(() => scribble.read('@tt{unclosed'), /zgal\.scrbl:1: unterminated/);
});

test('the plain text reference', () => {
  const text = new TextDocs('Intro.\n\n  (dispatch name material)\n\nA dispatch runs a\ncompute material.\n\n#:push gives push constants.\n');
  assert.equal(text.lookup('dispatch'), '```\n(dispatch name material)\n```\n\n*ZGAL reference (build/docs/zgal.txt)*');
  assert.match(text.lookup('#:push'), /#:push gives/);
  assert.equal(text.lookup('flaot'), null);
});

test('a checkout: the Scribble source, else the plain text, else nothing', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zgal-docs-'));
  const errors = [];
  const reference = new ReferenceDocs({ onError: (m) => errors.push(m) });
  try {
    assert.equal(reference.for(root), null);
    fs.mkdirSync(path.join(root, 'build', 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'build', 'docs', 'zgal.txt'), '(dispatch name material)\n');
    assert.ok(reference.for(root) instanceof TextDocs);
    fs.mkdirSync(path.join(root, 'dsl', 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dsl', 'docs', 'zgal.scrbl'), '@tt{unclosed\n');
    assert.ok(reference.for(root) instanceof TextDocs, 'an unreadable source falls back');
    assert.equal(errors.length, 1);
    fs.writeFileSync(path.join(root, 'dsl', 'docs', 'zgal.scrbl'), excerpt);
    fs.utimesSync(path.join(root, 'dsl', 'docs', 'zgal.scrbl'), new Date(), new Date(Date.now() + 5000));
    const docs = reference.for(root);
    assert.ok(docs instanceof ScribbleDocs);
    assert.equal(reference.for(root), docs, 'read once');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The real reference reads, and every form of its grammars has docs
test("the reference's forms", () => {
  const real = new ScribbleDocs(fs.readFileSync(path.join(repository, 'dsl', 'docs', 'zgal.scrbl'), 'utf8'));
  assert.ok(real.literals.size > 100);
  const bare = [...real.literals].filter((l) => l !== ':' && real.lookup(l) === `\`${l}\`: a ZGAL form`);
  // Literals with prose, or at least their forms from the grammar; the rest only name themselves
  assert.ok(bare.length < real.literals.size / 4, `forms without text: ${bare.join(' ')}`);
  for (const [name, text] of [
    ['struct', /Declares a struct/],
    ['graph', /A `graph` declares a render graph/],
    ['write!', /writes a buffer binding/],
    ['dispatch', /^```zgal\n\(dispatch /],
    ['#:push', /push constant/],
  ]) {
    assert.match(real.lookup(name), text, name);
  }
});
