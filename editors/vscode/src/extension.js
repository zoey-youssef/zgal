// The extension: checks .zgal files with the compiler when they're opened and saved, showing its
// errors as Problems and keeping the index each check writes, for go to definition, references and
// hover. The work is in modules free of the vscode API (discovery, runner, diagnostics,
// index-store, hover, reference-docs), so a language server can reuse them; this file only
// connects them to VS Code.
'use strict';
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const { findCompiler } = require('./discovery');
const { CheckRunner } = require('./runner');
const { diagnosticSpan } = require('./diagnostics');
const { IndexStore } = require('./index-store');
const { userHover } = require('./hover');
const { ReferenceDocs } = require('./reference-docs');

// Words as the language configuration has them (names with -, #:keywords), read from its one copy
const wordPattern = new RegExp(require('../language-configuration.json').wordPattern);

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
  const indexes = new IndexStore();
  const docs = new ReferenceDocs({ onError: (m) => output.appendLine(m) });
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

  // A file's lines: the editor's text when it's open, else the file's
  function readLines(file) {
    const open = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === file);
    if (open) return open.getText().split(/\r?\n/);
    try {
      return fs.readFileSync(file, 'utf8').split(/\r?\n/);
    } catch {
      return null;
    }
  }

  function lineText(file, line) {
    return (readLines(file) || [])[line - 1] || '';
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
    if (result.index) indexes.set(file, result.index);
  }

  // ---- Go to definition, references, hover ----
  const selector = { language: 'zgal', scheme: 'file' };
  const toRange = (e) => new vscode.Range(e.line - 1, e.column - 1, e.line - 1, e.column - 1 + e.length);
  const toLocation = (e) => new vscode.Location(vscode.Uri.file(e.file), toRange(e));
  const found = (document, position) => indexes.at(document.uri.fsPath, position.line + 1, position.character + 1);

  const definitionProvider = {
    provideDefinition(document, position) {
      const f = found(document, position);
      if (!f) return null;
      if (f.kind === 'import') return new vscode.Location(vscode.Uri.file(f.target), new vscode.Position(0, 0));
      return toLocation(f.definition);
    },
  };
  const referenceProvider = {
    provideReferences(document, position, referenceContext) {
      const f = found(document, position);
      if (!f || f.kind === 'import') return null;
      return indexes.references(f.definition, { includeDeclaration: referenceContext.includeDeclaration }).map(toLocation);
    },
  };
  const hoverProvider = {
    provideHover(document, position) {
      const f = found(document, position);
      if (f) return new vscode.Hover(new vscode.MarkdownString(userHover(f, readLines, { from: document.uri.fsPath })), toRange(f.range));
      const range = document.getWordRangeAtPosition(position, wordPattern);
      if (!range) return null;
      const checkout = compilerFor(document);
      const reference = checkout && docs.for(checkout.root);
      const text = reference && reference.lookup(document.getText(range));
      return text ? new vscode.Hover(new vscode.MarkdownString(text), range) : null;
    },
  };

  context.subscriptions.push(
    vscode.languages.registerDefinitionProvider(selector, definitionProvider),
    vscode.languages.registerReferenceProvider(selector, referenceProvider),
    vscode.languages.registerHoverProvider(selector, hoverProvider),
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
