// Reading the compiler's output: its errors, `file:line:column: error: message [id]` (dsl/private/
// errors.rkt's format-zgal-error), and the failures that aren't the source's fault (stale compiled
// files, a missing file, a crash), which the extension reports once instead of as Problems.
// Independent of the vscode API, so the tests (and a language server later) use it as is.
'use strict';
const path = require('node:path');

const errorLine = /^(.+?):(\d+):(\d+): (error|warning): (.*?)(?: \[([a-z0-9-]+)\])?$/;
const locationless = /^(error|warning): (.*?)(?: \[([a-z0-9-]+)\])?$/;

// Racket's messages when compiled files (.zo) don't match their sources or each other
const staleCompiled = /instantiate-linklet: mismatch|modules? need(?:s)? to be recompiled|compiled-load handler: .*version mismatch|read \(compiled\): wrong version/;

// The compiler's stderr and exit status as { diagnostics, problem }. diagnostics: { file (absolute,
// relative paths resolved against cwd, where the compiler ran), line, column (both from 1),
// message, id, severity }, for errors in the file checked or in a file it imports (the source
// given for one without a location). problem: null, or { kind, message } for a failure that isn't
// an error in the source: 'stale-compiled', 'missing-file' (exit 2) or 'compiler-failed'.
function parseCompilerOutput(stderr, status, { cwd, source }) {
  const diagnostics = [];
  const other = [];
  for (const line of stderr.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    let m = errorLine.exec(line);
    if (m && !/^\s/.test(line)) {
      diagnostics.push({
        file: path.resolve(cwd, m[1]),
        line: Number(m[2]),
        column: Number(m[3]),
        message: m[5],
        id: m[6] || null,
        severity: m[4],
      });
      continue;
    }
    m = locationless.exec(line);
    if (m) {
      diagnostics.push({ file: source, line: 1, column: 1, message: m[2], id: m[3] || null, severity: m[1] });
      continue;
    }
    other.push(line);
  }
  const text = other.join('\n');
  if (staleCompiled.test(stderr)) {
    return { diagnostics: [], problem: { kind: 'stale-compiled', message: firstLines(text) } };
  }
  if (status === 2 && diagnostics.length === 0) {
    return { diagnostics: [], problem: { kind: 'missing-file', message: firstLines(text) } };
  }
  if (status !== 0 && diagnostics.length === 0) {
    return { diagnostics: [], problem: { kind: 'compiler-failed', message: firstLines(text) || `the compiler exited with status ${status}` } };
  }
  return { diagnostics, problem: null };
}

function firstLines(text, n = 5) {
  return text.split('\n').slice(0, n).join('\n').trim();
}

// The columns (from 0, end exclusive) a diagnostic at `column` (from 1) covers on its line: the
// token there (a name, number, keyword or string), or one character
function diagnosticSpan(lineText, column) {
  const start = Math.max(0, Math.min(column - 1, lineText.length));
  if (lineText[start] === '"') {
    const close = lineText.indexOf('"', start + 1);
    if (close > start) return [start, close + 1];
  }
  const m = /^[^\s()\[\]{}";]+/.exec(lineText.slice(start));
  if (m) return [start, start + m[0].length];
  return [start, Math.min(start + 1, Math.max(lineText.length, start + 1))];
}

module.exports = { parseCompilerOutput, diagnosticSpan };
