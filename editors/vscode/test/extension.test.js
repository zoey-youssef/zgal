// The extension in a fake VS Code (fake-vscode.js) with the real compiler: Problems on open and
// save, cleared when fixed or closed, one message for a missing compiler, and go to definition,
// references and hover from the check's index and the reference
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { load } = require('./fake-vscode');
const { compiler, racket, repository } = require('./helpers');

async function until(condition, what, timeout = 60000) {
  const end = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

function activate(fake) {
  const context = { subscriptions: [] };
  fake.extension.activate(context);
  return () => context.subscriptions.forEach((s) => s.dispose());
}

test('Problems follow the file, its imports, and clear', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zgal-extension-'));
  const fake = load({ settings: { compilerPath: compiler, racketPath: racket } });
  const dispose = activate(fake);
  try {
    const lib = path.join(directory, 'lib.zgal');
    const top = path.join(directory, 'top.zgal');
    fs.writeFileSync(lib, '(struct Point (x flaot))\n');
    fs.writeFileSync(top, '(import "lib.zgal")\n(struct Other)\n');
    const document = fake.document(top);
    fake.textDocuments.push(document);
    fake.fire('open', document);
    await until(() => fake.collection.get(top)?.length || fake.collection.get(lib)?.length, 'Problems');
    // The import's error stops the check before the file's own
    const [problem] = fake.collection.get(lib);
    assert.equal(problem.source, 'zgal');
    assert.equal(problem.range.start.line, 0);
    assert.equal(fake.document(lib).getText(problem.range), 'flaot');

    fs.writeFileSync(lib, '(struct Point (x float))\n');
    fake.fire('save', document);
    await until(() => (fake.collection.get(lib) || []).length === 0 && fake.collection.get(top)?.length, 'the next error');
    assert.equal(fake.collection.get(top)[0].range.start.line, 1);

    fake.fire('close', document);
    assert.equal((fake.collection.get(top) || []).length, 0);
    // A non-ZGAL document is left alone
    fake.fire('open', fake.document(lib, 'plaintext'));
    assert.deepEqual(fake.messages, []);
  } finally {
    dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

for (const [name, configured, expected] of [
  ['a configured compiler that is missing', true, /zgal\.compilerPath is .*missing\.rkt, which doesn't exist/],
  ['no compiler found', false, /No ZGAL compiler found for a\.zgal: set zgal\.compilerPath/],
]) {
  test(`${name}: one message`, async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zgal-extension-'));
    const fake = load({ settings: configured ? { compilerPath: path.join(directory, 'missing.rkt') } : {} });
    const dispose = activate(fake);
    try {
      const file = path.join(directory, 'a.zgal');
      fs.writeFileSync(file, '(struct A)\n');
      fake.fire('open', fake.document(file));
      fake.fire('save', fake.document(file));
      assert.equal(fake.messages.length, 1);
      assert.match(fake.messages[0], expected);
    } finally {
      dispose();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
}

test('definition, references and hover', async () => {
  const fake = load({ settings: { compilerPath: compiler, racketPath: racket } });
  const dispose = activate(fake);
  try {
    const dots = path.join(repository, 'dsl', 'tests', 'index', 'dots.zgal');
    const shared = path.join(repository, 'dsl', 'tests', 'index', 'shared.zgal');
    const document = fake.document(dots);
    fake.textDocuments.push(document);
    const at = (line, column) => new fake.vscode.Position(line - 1, column - 1);
    // Before a check, only the reference's docs
    assert.equal(fake.providers.definition.provideDefinition(document, at(16, 23)), null);
    fake.fire('open', document);
    await until(() => fake.providers.definition.provideDefinition(document, at(16, 23)), 'the index');

    // (brighten tint 0.5): the imported function
    const definition = fake.providers.definition.provideDefinition(document, at(16, 23));
    assert.equal(definition.uri.fsPath, shared);
    assert.deepEqual([definition.range.start.line, definition.range.start.character], [8, 9]);
    const imported = fake.providers.definition.provideDefinition(document, at(3, 12));
    assert.equal(imported.uri.fsPath, shared);

    const references = fake.providers.references.provideReferences(document, at(19, 14), { includeDeclaration: true });
    assert.ok(references.length >= 3);
    assert.ok(references.every((r) => r.uri.fsPath === dots));

    const hover = (line, column) => fake.providers.hover.provideHover(document, at(line, column));
    assert.match(hover(16, 23).contents.value, /\*function\* in shared\.zgal\n\nBrightens a colour$/);
    // A form: the reference's text
    assert.match(hover(25, 4).contents.value, /^```zgal\n\(dispatch name material/);
    assert.match(hover(23, 72).contents.value, /`#:invocations \(x \[y \[z\]\]\)`, the invocations/);
    assert.equal(hover(1, 1), null, 'a comment');
  } finally {
    dispose();
  }
});
