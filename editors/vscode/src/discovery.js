// Finding the ZGAL compiler (dsl/zgal.rkt) for a .zgal file. Independent of the vscode API.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Where a ZGAL checkout's compiler is relative to a directory: the checkout itself, or a project
// pinning ZGAL as a submodule (`zgal`, or `external/zgal` as ppu and personal-site do)
const candidates = [['dsl', 'zgal.rkt'], ['zgal', 'dsl', 'zgal.rkt'], ['external', 'zgal', 'dsl', 'zgal.rkt']];

// The compiler for the file, as { compiler, root } (root is the ZGAL checkout), or null:
// `setting` (zgal.compilerPath, absolute or relative to `workspaceFolder`) if it's given, else the
// nearest of the candidates walking up from the file's directory. `exists` is for the tests.
function findCompiler(file, { setting = '', workspaceFolder = null, exists = fileExists } = {}) {
  if (setting) {
    const compiler = path.resolve(workspaceFolder || path.dirname(file), setting);
    return exists(compiler) ? { compiler, root: path.dirname(path.dirname(compiler)) } : null;
  }
  let directory = path.dirname(path.resolve(file));
  for (;;) {
    for (const c of candidates) {
      const compiler = path.join(directory, ...c);
      if (exists(compiler)) return { compiler, root: path.dirname(path.dirname(compiler)) };
    }
    const parent = path.dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

function fileExists(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

module.exports = { findCompiler };
