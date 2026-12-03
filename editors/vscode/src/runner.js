// Running the compiler's check on a file: one run gives its errors and, when it checks, its index
// (--index-out). Runs are debounced per file, and a new run for a file kills the one in flight.
// Independent of the vscode API: the extension gives it the settings and takes the results.
'use strict';
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseCompilerOutput } = require('./diagnostics');

// The arguments for checking `file` with `compiler`, writing its index to `indexFile` (none when
// null). -y (--make) recompiles the compiler's stale compiled files (.zo, git-ignored) before
// loading them, as raco make would, instead of failing with "instantiate-linklet: mismatch".
function checkArguments(compiler, file, indexFile) {
  return ['-y', compiler, '--check', ...(indexFile ? ['--index-out', indexFile] : []), file];
}

// What a compiler from before --index-out says to it
const unknownIndexOut = /unknown switch: --index-out/;

class CheckRunner {
  // racket(): the racket executable; delay: the debounce, in milliseconds; spawnProcess: for the tests
  constructor({ racket = () => 'racket', delay = 300, spawnProcess = spawn } = {}) {
    this.racket = racket;
    this.delay = delay;
    this.spawnProcess = spawnProcess;
    this.timers = new Map();
    this.running = new Map();
    // Compilers without --index-out: path -> the compiler file's mtime when it said so
    this.withoutIndex = new Map();
    this.directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zgal-vscode-'));
  }

  // Checks the file after the debounce, with the compiler; resolves with the result (see run), or
  // with null if a later request for the file replaced this one
  schedule(file, compiler) {
    const previous = this.timers.get(file);
    if (previous) {
      clearTimeout(previous.timer);
      previous.resolve(null);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.timers.delete(file);
        this.run(file, compiler).then(resolve);
      }, this.delay);
      this.timers.set(file, { timer, resolve });
    });
  }

  // Checks the file now, killing a check of it in flight (which then resolves with null). Resolves
  // with { file, diagnostics, problem, index } (parseCompilerOutput's, and the index when it checks).
  // A compiler without --index-out is run again without it, and remembered until its file changes:
  // its errors, and no index.
  async run(file, compiler) {
    this.cancel(file, { pending: false });
    const entry = { child: null, cancelled: false };
    this.running.set(file, entry);
    const mtime = modified(compiler);
    let indexFile = null;
    if (mtime === null || this.withoutIndex.get(compiler) !== mtime) {
      this.withoutIndex.delete(compiler);
      indexFile = path.join(this.directory, crypto.createHash('sha1').update(file).digest('hex') + '.json');
      fs.rmSync(indexFile, { force: true });
    }
    let out = await this.execute(entry, file, compiler, indexFile);
    if (!out.error && !entry.cancelled && indexFile && out.status !== 0 && unknownIndexOut.test(out.stderr)) {
      if (mtime !== null) this.withoutIndex.set(compiler, mtime);
      indexFile = null;
      out = await this.execute(entry, file, compiler, null);
    }
    if (this.running.get(file) === entry) this.running.delete(file);
    if (entry.cancelled) return null;
    if (out.error) return this.spawnFailed(file, out.error);
    const result = { file, ...parseCompilerOutput(out.stderr, out.status, { cwd: path.dirname(file), source: file }), index: null };
    if (indexFile && out.status === 0 && !result.problem) {
      try {
        result.index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
      } catch {
        // It checked but didn't write the index: errors only
      }
    }
    return result;
  }

  // One run of the compiler, as the entry's child: { status, stderr } or { error }
  execute(entry, file, compiler, indexFile) {
    return new Promise((resolve) => {
      if (entry.cancelled) return resolve({ status: null, stderr: '' });
      let child;
      try {
        child = this.spawnProcess(this.racket(), checkArguments(compiler, file, indexFile), {
          cwd: path.dirname(file),
          stdio: ['ignore', 'ignore', 'pipe'],
        });
      } catch (error) {
        resolve({ error });
        return;
      }
      entry.child = child;
      let stderr = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d) => (stderr += d));
      let settled = false;
      const finish = (out) => {
        if (settled) return;
        settled = true;
        resolve(out);
      };
      child.on('error', (error) => finish({ error }));
      child.on('close', (status) => finish({ status, stderr }));
    });
  }

  spawnFailed(file, error) {
    const message =
      error.code === 'ENOENT'
        ? `can't run ${this.racket()}: set zgal.racketPath to Racket's racket executable`
        : `can't run ${this.racket()}: ${error.message}`;
    return { file, diagnostics: [], problem: { kind: 'no-racket', message }, index: null };
  }

  // Stops the file's checks: the one in flight, and (unless pending is false) the one waiting
  cancel(file, { pending = true } = {}) {
    if (pending) {
      const waiting = this.timers.get(file);
      if (waiting) {
        clearTimeout(waiting.timer);
        waiting.resolve(null);
        this.timers.delete(file);
      }
    }
    const entry = this.running.get(file);
    if (entry) {
      entry.cancelled = true;
      if (entry.child) entry.child.kill();
      this.running.delete(file);
    }
  }

  dispose() {
    for (const file of [...this.timers.keys(), ...this.running.keys()]) this.cancel(file);
    fs.rmSync(this.directory, { recursive: true, force: true });
  }
}

// The file's modification time, or null if it can't be read
function modified(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

module.exports = { CheckRunner, checkArguments };
