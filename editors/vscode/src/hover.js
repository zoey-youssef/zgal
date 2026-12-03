// Hover text (Markdown) for a name the index knows: its kind and where it's declared, the
// definition's first line, and the comment directly above it. Independent of the vscode API:
// readLines(file) gives a file's lines (the editor's text when it's open).
'use strict';
const path = require('node:path');

// The `;` comment lines directly above line (from 1), without their semicolons
function docComment(lines, line) {
  const comment = [];
  for (let k = line - 2; k >= 0; k--) {
    const m = /^\s*;+ ?(.*)$/.exec(lines[k]);
    if (!m) break;
    comment.unshift(m[1]);
  }
  return comment.join('\n').trim();
}

function escape(text) {
  return text.replace(/[\\`*_<>[\]#|]/g, '\\$&');
}

// Markdown for a definition, or (for an import's path) the file it imports
function userHover(found, readLines, { from } = {}) {
  if (found.kind === 'import') return '`import` ' + escape(path.basename(found.target)) + '\n\n' + escape(found.target);
  const d = found.definition;
  const lines = readLines(d.file) || [];
  const first = (lines[d.line - 1] || '').trim();
  const where = d.file === from ? '' : ` in ${escape(path.basename(d.file))}`;
  const container = d.container ? ` of ${escape(d.container)}` : '';
  let text = '```zgal\n' + first + '\n```\n\n' + `*${escape(d.kind)}*${container}${where}`;
  const comment = docComment(lines, d.line);
  if (comment) text += '\n\n' + escape(comment).replace(/\n/g, '  \n');
  return text;
}

module.exports = { userHover, docComment };
