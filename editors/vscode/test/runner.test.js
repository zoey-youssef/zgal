// Running checks (src/runner.js): with the real compiler, and with a fake process for the
// debounce and killing a run in flight
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CheckRunner, checkArguments } = require('../src/runner');
const { repository, compiler, racket } = require('./helpers');

test('a check gives the index, and an error gives Problems and no index', async () => {
  const runner = new CheckRunner({ racket: () => racket, delay: 0 });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zgal-runner-'));
  try {
    const simple = path.join(repository, 'examples', 'simple', 'simple.zgal');
    const good = await runner.run(simple, compiler);
    assert.deepEqual(good.diagnostics, []);
    assert.equal(good.problem, null);
    assert.equal(good.index.version, 1);
    assert.equal(good.index.file, simple);
    assert.ok(good.index.definitions.length > 0);

    const broken = path.join(directory, 'broken.zgal');
    fs.writeFileSync(broken, '(struct Broken)\n');
    const bad = await runner.run(broken, compiler);
    assert.equal(bad.index, null);
    assert.equal(bad.problem, null);
    assert.equal(bad.diagnostics.length, 1);
    assert.equal(bad.diagnostics[0].file, broken);
    assert.equal(bad.diagnostics[0].line, 1);
  } finally {
    runner.dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  }
  assert.equal(fs.existsSync(runner.directory), false);
});

test('a missing racket is one problem', async () => {
  const runner = new CheckRunner({ racket: () => '/nonexistent/racket', delay: 0 });
  const result = await runner.run(path.join(repository, 'examples', 'simple', 'simple.zgal'), compiler);
  runner.dispose();
  assert.equal(result.problem.kind, 'no-racket');
  assert.match(result.problem.message, /zgal\.racketPath/);
});

test('the arguments recompile stale compiled files', () => {
  assert.deepEqual(checkArguments('/z/dsl/zgal.rkt', '/p/a.zgal', '/t/i.json'), ['-y', '/z/dsl/zgal.rkt', '--check', '--index-out', '/t/i.json', '/p/a.zgal']);
  assert.deepEqual(checkArguments('/z/dsl/zgal.rkt', '/p/a.zgal', null), ['-y', '/z/dsl/zgal.rkt', '--check', '/p/a.zgal']);
});

// A process that exits when told to (or by itself, with autoExit(args)'s [status, stderr]), or when
// killed
function fakeSpawn(log, autoExit = null) {
  return (command, args) => {
    const child = new EventEmitter();
    child.stderr = new PassThrough();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      setImmediate(() => child.emit('close', null));
    };
    child.exit = (status, stderr = '') => {
      child.stderr.end(stderr);
      setImmediate(() => child.emit('close', status));
    };
    log.push({ args, child });
    const exit = autoExit && autoExit(args);
    if (exit) child.exit(...exit);
    return child;
  };
}

test('requests in the debounce run once, with the last', async () => {
  const log = [];
  const runner = new CheckRunner({ delay: 20, spawnProcess: fakeSpawn(log) });
  const first = runner.schedule('/p/a.zgal', '/z1/dsl/zgal.rkt');
  const second = runner.schedule('/p/a.zgal', '/z2/dsl/zgal.rkt');
  assert.equal(await first, null);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(log.length, 1);
  assert.equal(log[0].args[1], '/z2/dsl/zgal.rkt');
  log[0].child.exit(1, 'a.zgal:1:1: error: bad [bad-form]\n');
  const result = await second;
  assert.equal(result.diagnostics[0].message, 'bad');
  runner.dispose();
});

test('a new run kills the one in flight', async () => {
  const log = [];
  const runner = new CheckRunner({ delay: 0, spawnProcess: fakeSpawn(log) });
  const first = runner.run('/p/a.zgal', '/z/dsl/zgal.rkt');
  const other = runner.run('/p/b.zgal', '/z/dsl/zgal.rkt');
  const second = runner.run('/p/a.zgal', '/z/dsl/zgal.rkt');
  assert.equal(log[0].child.killed, true);
  assert.equal(log[1].child.killed, false, "another file's run goes on");
  assert.equal(await first, null);
  log[2].child.exit(0);
  log[1].child.exit(0);
  assert.deepEqual((await second).diagnostics, []);
  assert.deepEqual((await other).diagnostics, []);
  runner.dispose();
});

test('cancel stops a waiting and a running check', async () => {
  const log = [];
  const runner = new CheckRunner({ delay: 10, spawnProcess: fakeSpawn(log) });
  const running = runner.run('/p/a.zgal', '/z/dsl/zgal.rkt');
  const waiting = runner.schedule('/p/a.zgal', '/z/dsl/zgal.rkt');
  runner.cancel('/p/a.zgal');
  assert.equal(await running, null);
  assert.equal(await waiting, null);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(log.length, 1);
  runner.dispose();
});

test('a compiler without --index-out is run again without it, until it changes', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zgal-runner-'));
  const old = path.join(directory, 'zgal.rkt');
  fs.writeFileSync(old, '');
  // As origin/main's compiler before --index-out: racket/cmdline rejects the switch
  let supportsIndex = false;
  const log = [];
  const runner = new CheckRunner({
    delay: 0,
    spawnProcess: fakeSpawn(log, (args) =>
      args.includes('--index-out') && !supportsIndex
        ? [1, 'zgal: unknown switch: --index-out\n']
        : [1, 'a.zgal:2:3: error: bad [bad-form]\n']),
  });
  try {
    const first = await runner.run('/p/a.zgal', old);
    assert.deepEqual(log.map((l) => l.args.includes('--index-out')), [true, false]);
    assert.equal(first.problem, null);
    assert.deepEqual(first.diagnostics.map((d) => [d.line, d.column, d.message]), [[2, 3, 'bad']]);
    assert.equal(first.index, null);

    await runner.run('/p/b.zgal', old);
    assert.deepEqual(log.slice(2).map((l) => l.args.includes('--index-out')), [false], 'remembered');

    // A new compiler (its file changed) is asked again
    supportsIndex = true;
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(old, later, later);
    await runner.run('/p/a.zgal', old);
    assert.deepEqual(log.slice(3).map((l) => l.args.includes('--index-out')), [true]);
  } finally {
    runner.dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a real compiler from before --index-out still gives Problems', { skip: !process.env.ZGAL_OLD_COMPILER && 'set ZGAL_OLD_COMPILER to such a dsl/zgal.rkt' }, async () => {
  const runner = new CheckRunner({ racket: () => racket, delay: 0 });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zgal-runner-'));
  try {
    const broken = path.join(directory, 'broken.zgal');
    fs.writeFileSync(broken, '(struct Broken)\n');
    const bad = await runner.run(broken, process.env.ZGAL_OLD_COMPILER);
    assert.equal(bad.problem, null);
    assert.equal(bad.diagnostics.length, 1);
    assert.equal(bad.index, null);
  } finally {
    runner.dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
