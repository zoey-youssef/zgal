// The part of the vscode API the extension uses, enough to activate it in node --test. load()
// returns { vscode, extension } with a fresh extension module bound to this fake.
'use strict';
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');

function createFake({ settings = {} } = {}) {
  const emitters = {};
  const on = (name) => (listener) => {
    (emitters[name] ||= []).push(listener);
    return { dispose() {} };
  };
  const fire = (name, value) => (emitters[name] || []).forEach((l) => l(value));

  class Position {
    constructor(line, character) {
      this.line = line;
      this.character = character;
    }
  }
  class Range {
    constructor(a, b, c, d) {
      if (a instanceof Position) [this.start, this.end] = [a, b];
      else [this.start, this.end] = [new Position(a, b), new Position(c, d)];
    }
    isEqual(o) {
      return this.start.line === o.start.line && this.start.character === o.start.character && this.end.line === o.end.line && this.end.character === o.end.character;
    }
  }
  class Diagnostic {
    constructor(range, message, severity) {
      Object.assign(this, { range, message, severity });
    }
  }
  const Uri = {
    file: (p) => ({ scheme: 'file', fsPath: p, toString: () => 'file://' + p }),
  };
  const collection = new Map();
  const messages = [];
  const textDocuments = [];

  function document(file, languageId = 'zgal') {
    const text = () => fs.readFileSync(file, 'utf8');
    return {
      uri: Uri.file(file),
      languageId,
      get lineCount() {
        return text().split('\n').length;
      },
      lineAt: (n) => ({ text: text().split('\n')[n] }),
      getText: (range) => {
        if (!range) return text();
        const line = text().split('\n')[range.start.line];
        return line.slice(range.start.character, range.end.character);
      },
      getWordRangeAtPosition: (position, pattern) => {
        const line = text().split('\n')[position.line];
        const re = new RegExp(pattern.source, 'g');
        for (let m; (m = re.exec(line)); ) {
          if (m.index <= position.character && position.character <= m.index + m[0].length) {
            return new Range(position.line, m.index, position.line, m.index + m[0].length);
          }
          if (m[0].length === 0) re.lastIndex++;
        }
        return undefined;
      },
    };
  }

  const providers = {};
  const vscode = {
    Position,
    Range,
    Diagnostic,
    Uri,
    DiagnosticSeverity: { Error: 0, Warning: 1 },
    Location: class {
      constructor(uri, range) {
        Object.assign(this, { uri, range });
      }
    },
    MarkdownString: class {
      constructor(value = '') {
        this.value = value;
      }
      appendMarkdown(v) {
        this.value += v;
        return this;
      }
      appendCodeblock(code, language) {
        this.value += '\n```' + language + '\n' + code + '\n```\n';
        return this;
      }
    },
    Hover: class {
      constructor(contents, range) {
        Object.assign(this, { contents, range });
      }
    },
    window: {
      createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
      showWarningMessage: (m) => messages.push(m),
      showInformationMessage: (m) => messages.push(m),
    },
    languages: {
      createDiagnosticCollection: () => ({
        set: (uri, list) => collection.set(uri.fsPath, list),
        get: (uri) => collection.get(uri.fsPath),
        delete: (uri) => collection.delete(uri.fsPath),
        dispose() {},
      }),
      registerDefinitionProvider: (_s, p) => ((providers.definition = p), { dispose() {} }),
      registerReferenceProvider: (_s, p) => ((providers.references = p), { dispose() {} }),
      registerHoverProvider: (_s, p) => ((providers.hover = p), { dispose() {} }),
    },
    workspace: {
      textDocuments,
      getWorkspaceFolder: () => undefined,
      getConfiguration: () => ({ get: (key) => settings[key] }),
      onDidOpenTextDocument: on('open'),
      onDidSaveTextDocument: on('save'),
      onDidCloseTextDocument: on('close'),
      onDidChangeConfiguration: on('configuration'),
    },
  };
  return { vscode, fire, collection, messages, document, providers, textDocuments };
}

// The extension, loaded fresh against the fake
function load(options) {
  const fake = createFake(options);
  const source = path.join(__dirname, '..', 'src');
  for (const key of Object.keys(require.cache)) if (key.startsWith(source)) delete require.cache[key];
  const original = Module._load;
  Module._load = function (request, ...rest) {
    return request === 'vscode' ? fake.vscode : original.call(this, request, ...rest);
  };
  try {
    fake.extension = require(path.join(source, 'extension.js'));
  } finally {
    Module._load = original;
  }
  return fake;
}

module.exports = { load };
