// Every snippet compiles as written (its placeholders' defaults). Each builds on the ones before it
// (a graph instantiates the materials, an app runs the graph, main runs the app), so each is compiled
// with those, into a temporary directory (C++ and GLSL).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { extensionDirectory, compiler, runRacket } = require('./helpers');

const snippets = JSON.parse(fs.readFileSync(path.join(extensionDirectory, 'snippets', 'zgal.json'), 'utf8'));

// A snippet's body with each placeholder's default, and tab stops and choices removed
function expand(body) {
  let text = body.join('\n');
  let previous;
  do {
    previous = text;
    text = text.replace(/\$\{\d+:([^${}]*)\}/g, '$1').replace(/\$\{\d+\|([^,|]*)[^|]*\|\}/g, '$1');
  } while (text !== previous);
  return text.replace(/\$\{?\d+\}?/g, '');
}

test('the expansion of placeholders', () => {
  assert.equal(expand(['(a ${1:b} ${2:(c ${3:d})})$0']), '(a b (c d))');
  assert.equal(expand(['${1|x,y|} $1']), 'x ');
});

const order = ['Compute material', 'Graphics material', 'Graph', 'App', 'Main'];

test('the snippets are the ones checked here', () => {
  assert.deepEqual(Object.keys(snippets).sort(), [...order].sort());
});

for (let i = 0; i < order.length; i++) {
  test(`snippet ${order[i]} compiles`, () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zgal-snippets-'));
    try {
      const file = path.join(directory, 'snippets.zgal');
      const text = order.slice(0, i + 1).map((name) => expand(snippets[name].body)).join('\n\n') + '\n';
      fs.writeFileSync(file, text);
      const r = runRacket([compiler, '--cpp-out', directory, '--glsl-out', directory, file]);
      assert.equal(r.status, 0, `${r.stderr}\n${text}`);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
}
