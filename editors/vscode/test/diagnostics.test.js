// The compiler's output read as Problems (src/diagnostics.js): its error lines, and the failures
// that aren't the source's (stale compiled files, a missing file, a crash)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseCompilerOutput, diagnosticSpan } = require('../src/diagnostics');
const { compiler, runRacket } = require('./helpers');

const cwd = '/work/project';
const source = '/work/project/a.zgal';

test('error lines', () => {
  const stderr = [
    'a.zgal:3:9: error: unknown type flaot [unknown-type]',
    '/work/lib/b.zgal:12:1: error: Fill: no binding named out [unknown-binding]',
    'error: the program has no graph [no-graph]',
    '',
  ].join('\n');
  assert.deepEqual(parseCompilerOutput(stderr, 1, { cwd, source }), {
    diagnostics: [
      { file: '/work/project/a.zgal', line: 3, column: 9, message: 'unknown type flaot', id: 'unknown-type', severity: 'error' },
      { file: '/work/lib/b.zgal', line: 12, column: 1, message: 'Fill: no binding named out', id: 'unknown-binding', severity: 'error' },
      { file: source, line: 1, column: 1, message: 'the program has no graph', id: 'no-graph', severity: 'error' },
    ],
    problem: null,
  });
});

test('a message with colons and brackets keeps them', () => {
  const { diagnostics } = parseCompilerOutput('a.zgal:1:2: error: expected (x: float) [a] here [bad-form]\n', 1, { cwd, source });
  assert.equal(diagnostics[0].message, 'expected (x: float) [a] here');
  assert.equal(diagnostics[0].id, 'bad-form');
});

test('success clears', () => {
  assert.deepEqual(parseCompilerOutput('', 0, { cwd, source }), { diagnostics: [], problem: null });
});

test('stale compiled files are a problem, not a source error', () => {
  const stderr =
    'instantiate-linklet: mismatch;\n reference to a variable that is not exported\n  modules need to be recompiled\n  variable: zz-extra\n';
  const { diagnostics, problem } = parseCompilerOutput(stderr, 1, { cwd, source });
  assert.deepEqual(diagnostics, []);
  assert.equal(problem.kind, 'stale-compiled');
});

test('a missing file and a crash', () => {
  assert.equal(parseCompilerOutput('zgal: /x.zgal doesn\'t exist\n', 2, { cwd, source }).problem.kind, 'missing-file');
  const crash = parseCompilerOutput('car: contract violation\n  expected: pair?\n', 1, { cwd, source });
  assert.equal(crash.problem.kind, 'compiler-failed');
  assert.match(crash.problem.message, /contract violation/);
});

test('spans cover the token at the column', () => {
  assert.deepEqual(diagnosticSpan('  (in uv flaot)', 10), [9, 14]);
  assert.deepEqual(diagnosticSpan('(import "nope.zgal")', 9), [8, 19]);
  assert.deepEqual(diagnosticSpan('(foo)', 1), [0, 1]);
  assert.deepEqual(diagnosticSpan('', 1), [0, 1]);
});

// The real compiler's output for an error in an imported file, parsed
test('the compiler\'s errors', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zgal-diagnostics-'));
  try {
    fs.writeFileSync(path.join(directory, 'lib.zgal'), '(struct Point (x flaot))\n');
    fs.writeFileSync(path.join(directory, 'top.zgal'), '(import "lib.zgal")\n');
    const run = runRacket([compiler, '--check', 'top.zgal'], { cwd: directory });
    const { diagnostics, problem } = parseCompilerOutput(run.stderr, run.status, { cwd: directory, source: path.join(directory, 'top.zgal') });
    assert.equal(problem, null);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].file, path.join(directory, 'lib.zgal'));
    assert.equal(diagnostics[0].line, 1);
    assert.ok(diagnostics[0].id);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
