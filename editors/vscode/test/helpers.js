// Shared by the tests: the checkout they run in, and running its compiler
'use strict';
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const extensionDirectory = path.resolve(__dirname, '..');
const repository = path.resolve(extensionDirectory, '..', '..');
const compiler = path.join(repository, 'dsl', 'zgal.rkt');
const racket = process.env.RACKET || 'racket';

// Runs racket with the arguments; returns { status, stdout, stderr }
function runRacket(args, options = {}) {
  const r = spawnSync(racket, args, { encoding: 'utf8', ...options });
  if (r.error) throw r.error;
  return r;
}

// The compiler's names the grammar lists (compiler-names.rkt), read once
let compilerNames;
function getCompilerNames() {
  if (!compilerNames) {
    compilerNames = JSON.parse(execFileSync(racket, [path.join(__dirname, 'compiler-names.rkt')], { encoding: 'utf8' }));
  }
  return compilerNames;
}

module.exports = { extensionDirectory, repository, compiler, racket, runRacket, getCompilerNames };
