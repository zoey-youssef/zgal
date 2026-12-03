// The extension: checks .zgal files with the compiler when they're opened and saved, showing its
// errors as Problems. The work is in modules free of the vscode API (discovery, runner,
// diagnostics), so a language server can reuse them; this file only connects them to VS Code.
'use strict';
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const { findCompiler } = require('./discovery');
const { CheckRunner } = require('./runner');
const { diagnosticSpan } = require('./diagnostics');

// What to tell the user for a run that failed without errors in the source (runner's problems)
const problemAdvice = {
  'stale-compiled': (compiler) => `ZGAL's compiled files are stale and couldn't be rebuilt: run raco make ${compiler}`,
  'no-racket': () => '',
  'missing-file': () => '',
  'compiler-failed': () => 'The ZGAL compiler failed',
};

function activate(context) {
  const output = vscode.window.createOutputChannel('ZGAL');
  const problems = vscode.languages.createDiagnosticCollection('zgal');
  const settings = (uri) => vscode.workspace.getConfiguration('zgal', uri);
  const runner = new CheckRunner({ racket: () => settings().get('racketPath') || 'racket' });
  const reported = new Map();
  // Messages shown once, until the condition clears
  const shown = new Set();
  const notify = (key, message) => {
    if (shown.has(key)) return;
    shown.add(key);
    vscode.window.showWarningMessage(message);
  };

  // The compiler setting for the document: { setting, workspaceFolder }
  function compilerSetting(document) {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    return { setting: settings(document.uri).get('compilerPath') || '', workspaceFolder: folder ? folder.uri.fsPath : null };
  }

  function compilerFor(document) {
    return findCompiler(document.uri.fsPath, compilerSetting(document));
  }

  function lineText(file, line) {
    const open = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === file);
    if (open) return line - 1 < open.lineCount ? open.lineAt(line - 1).text : '';
    try {
      return fs.readFileSync(file, 'utf8').split(/\r?\n/)[line - 1] || '';
    } catch {
      return '';
    }
  }

  // Each checked file's last Problems, by the file they're on (itself and the files it imports).
  // A file shows the union: an imported file's error comes from each file that imports it.
  function publish(file, result) {
    const previous = reported.get(file) || new Map();
    const current = new Map();
    for (const d of result.diagnostics) {
      const [start, end] = diagnosticSpan(lineText(d.file, d.line), d.column);
      const range = new vscode.Range(d.line - 1, start, d.line - 1, end);
      const severity = d.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error;
      const diagnostic = new vscode.Diagnostic(range, d.message, severity);
      diagnostic.source = 'zgal';
      if (d.id) diagnostic.code = d.id;
      if (!current.has(d.file)) current.set(d.file, []);
      current.get(d.file).push(diagnostic);
    }
    if (current.size === 0) reported.delete(file);
    else reported.set(file, current);
    for (const f of new Set([...previous.keys(), ...current.keys()])) refresh(f);
  }

  function refresh(f) {
    const all = [];
    for (const byFile of reported.values()) {
      for (const d of byFile.get(f) || []) {
        if (!all.some((a) => a.message === d.message && a.range.isEqual(d.range))) all.push(d);
      }
    }
    problems.set(vscode.Uri.file(f), all);
  }

  async function check(document) {
    if (document.languageId !== 'zgal' || document.uri.scheme !== 'file') return;
    const file = document.uri.fsPath;
    const found = compilerFor(document);
    if (!found) {
      const { setting, workspaceFolder } = compilerSetting(document);
      if (setting) {
        const configured = path.resolve(workspaceFolder || path.dirname(file), setting);
        notify(
          `missing-compiler:${configured}`,
          `zgal.compilerPath is ${configured}, which doesn't exist: point it at a checkout's dsl/zgal.rkt, or clear it to find the compiler from the file.`,
        );
      } else {
        notify(
          'no-compiler',
          `No ZGAL compiler found for ${path.basename(file)}: set zgal.compilerPath to a checkout's dsl/zgal.rkt.`,
        );
      }
      return;
    }
    const result = await runner.schedule(file, found.compiler);
    if (!result) return; // replaced by a later check
    if (result.problem) {
      const advice = problemAdvice[result.problem.kind](found.compiler);
      output.appendLine(`${file}: ${result.problem.message}`);
      notify(`${result.problem.kind}:${found.compiler}`, [advice, result.problem.message].filter(Boolean).join(': '));
      return;
    }
    for (const key of [...shown]) if (key.endsWith(`:${found.compiler}`)) shown.delete(key);
    publish(file, result);
  }

  context.subscriptions.push(
    output,
    problems,
    { dispose: () => runner.dispose() },
    vscode.workspace.onDidOpenTextDocument((d) => check(d)),
    vscode.workspace.onDidSaveTextDocument((d) => check(d)),
    vscode.workspace.onDidCloseTextDocument((d) => {
      const file = d.uri.fsPath;
      runner.cancel(file);
      publish(file, { diagnostics: [] });
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('zgal')) return;
      shown.clear();
      for (const d of vscode.workspace.textDocuments) check(d);
    }),
  );
  for (const d of vscode.workspace.textDocuments) check(d);
}

function deactivate() {}

module.exports = { activate, deactivate };
