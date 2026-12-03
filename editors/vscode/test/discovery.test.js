// Finding the compiler for a file (src/discovery.js)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { findCompiler } = require('../src/discovery');
const { repository, compiler } = require('./helpers');
const path = require('node:path');

const existing = (...files) => (p) => files.includes(p);

test('the nearest checkout walking up', () => {
  const exists = existing('/w/zgal/dsl/zgal.rkt', '/w/zgal/examples/app/zgal/dsl/zgal.rkt');
  assert.deepEqual(findCompiler('/w/zgal/examples/simple/simple.zgal', { exists }), { compiler: '/w/zgal/dsl/zgal.rkt', root: '/w/zgal' });
  // Every candidate at a level before the level above: a project's own pin is nearer than the
  // checkout it sits in
  assert.deepEqual(findCompiler('/w/zgal/examples/app/x.zgal', { exists }), {
    compiler: '/w/zgal/examples/app/zgal/dsl/zgal.rkt',
    root: '/w/zgal/examples/app/zgal',
  });
});

test('a submodule: zgal or external/zgal', () => {
  assert.deepEqual(findCompiler('/w/ppu/shaders/a.zgal', { exists: existing('/w/ppu/external/zgal/dsl/zgal.rkt') }), {
    compiler: '/w/ppu/external/zgal/dsl/zgal.rkt',
    root: '/w/ppu/external/zgal',
  });
  assert.deepEqual(findCompiler('/w/app/src/deep/a.zgal', { exists: existing('/w/app/zgal/dsl/zgal.rkt') }).root, '/w/app/zgal');
  // The checkout's own compiler comes before a submodule beside it
  const exists = existing('/w/app/dsl/zgal.rkt', '/w/app/zgal/dsl/zgal.rkt');
  assert.equal(findCompiler('/w/app/a.zgal', { exists }).compiler, '/w/app/dsl/zgal.rkt');
});

test('none', () => {
  assert.equal(findCompiler('/w/other/a.zgal', { exists: existing() }), null);
});

test('the setting wins, relative to the workspace folder', () => {
  const exists = existing('/w/zgal/dsl/zgal.rkt', '/opt/zgal/dsl/zgal.rkt');
  assert.equal(findCompiler('/w/zgal/a.zgal', { setting: '/opt/zgal/dsl/zgal.rkt', exists }).compiler, '/opt/zgal/dsl/zgal.rkt');
  assert.equal(
    findCompiler('/w/zgal/sub/a.zgal', { setting: 'dsl/zgal.rkt', workspaceFolder: '/w/zgal', exists }).compiler,
    '/w/zgal/dsl/zgal.rkt',
  );
  // A setting naming no file finds nothing rather than falling back
  assert.equal(findCompiler('/w/zgal/a.zgal', { setting: '/nowhere/zgal.rkt', exists }), null);
});

test('this checkout, on disk', () => {
  assert.deepEqual(findCompiler(path.join(repository, 'examples', 'simple', 'simple.zgal')), { compiler, root: repository });
});
