// Hover docs for ZGAL's own names (forms, keywords, built-ins) from the reference of the ZGAL
// checkout the compiler is in: dsl/docs/zgal.scrbl, read at run time; if that's missing or can't
// be read, build/docs/zgal.txt (make docs); for a grammar's literal with no prose, its name.
// Independent of the vscode API.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const scribble = require('./scribble');

const maximumLength = 1500;

// The head name a code snippet is about: `(dispatch name ...)` and `dispatch` are dispatch's,
// `#:push ((field ...))` is #:push's
function headOf(text) {
  const m = /^\(?\s*([^\s()[\]{}"]+)/.exec(text.trim());
  return m ? m[1] : null;
}

// Every name a block's code snippets (@racket, @tt) are about (heads, the first of them first),
// and the one it starts with (first)
function codeHeads(nodes) {
  const heads = [];
  let first = null;
  let seenText = false;
  for (const n of nodes || []) {
    if (typeof n === 'string') {
      if (n.trim()) seenText = true;
      continue;
    }
    if (n.type !== 'at') continue;
    if (n.cmd === 'racket' || n.cmd === 'tt') {
      const text = n.cmd === 'racket' ? (n.args || []).map(scribble.printDatum).join(' ') : scribble.plain(n.body);
      const head = headOf(text);
      if (head) {
        heads.push(head);
        if (!seenText && first === null) first = head;
      }
      seenText = true;
    } else if (n.body) {
      const inner = codeHeads(n.body);
      heads.push(...inner.heads);
      if (!seenText && first === null) first = inner.first;
      seenText = true;
    }
  }
  return { heads, first };
}

function truncate(text) {
  if (text.length <= maximumLength) return text;
  const cut = text.lastIndexOf('. ', maximumLength);
  return text.slice(0, cut > maximumLength / 2 ? cut + 1 : maximumLength) + ' …';
}

class ScribbleDocs {
  constructor(text) {
    const { sections, context } = scribble.structure(scribble.read(text));
    this.sections = sections;
    this.context = context;
    this.literals = new Set();
    for (const s of sections) for (const b of s.blocks) if (b.kind === 'grammar') b.grammar.literals.forEach((l) => this.literals.add(l));
    // Each block's names, computed once
    for (const s of sections) {
      for (const b of s.blocks) {
        if (b.nodes) Object.assign(b, codeHeads(b.nodes));
      }
    }
  }

  text(block) {
    return truncate(scribble.markdown(block.nodes, this.context).trim());
  }

  footer(section) {
    return section && section.title ? `\n\n*ZGAL reference: ${escape(section.title)}*` : '';
  }

  // The grammar alternatives that are forms headed by `name`, as { section, lines, own }
  alternatives(name) {
    const found = [];
    for (const s of this.sections) {
      for (const b of s.blocks) {
        if (b.kind !== 'grammar' || !b.grammar.literals.includes(name)) continue;
        const lines = [];
        for (const p of b.grammar.productions) {
          for (const a of p.alternatives) if (headOf(a) === name && a.startsWith('(')) lines.push(a);
        }
        // The form's own grammar (graph-form = (graph Name ...)) before ones listing it
        const first = b.grammar.productions[0];
        const own = first.name === `${name}-form` || (first.alternatives.length === 1 && headOf(first.alternatives[0]) === name);
        if (lines.length) found.push({ section: s, lines, own });
      }
    }
    return found.sort((a, b) => b.own - a.own);
  }

  // Markdown for the name, or null
  lookup(name) {
    if (!name) return null;
    const grammarBlock = (lines) => '```zgal\n' + lines.join('\n') + '\n```\n\n';
    // A section about it: @subsection{@racket[struct]}
    for (const s of this.sections) {
      const h = s.heading || [];
      if (h.length === 1 && h[0].type === 'at' && h[0].cmd === 'racket' && scribble.plain(h).trim() === name) {
        const lines = s.blocks.filter((b) => b.kind === 'grammar').flatMap((b) => b.grammar.productions.map((p) => `${p.name} = ${p.alternatives.join('\n    | ')}`));
        const prose = s.blocks.find((b) => b.kind === 'paragraph');
        return (lines.length ? grammarBlock(lines) : '') + (prose ? this.text(prose) : '') + this.footer(s);
      }
    }
    const alternatives = this.alternatives(name);
    const forms = alternatives.length ? grammarBlock([...new Set(alternatives.flatMap((a) => a.lines))].slice(0, 8)) : '';
    // An entry starting with it: @item{@racket[(write! place value)] writes ...}, or a table row
    for (const s of this.sections) {
      for (const b of s.blocks) {
        if ((b.kind === 'item' || b.kind === 'row') && b.first === name) return forms + this.text(b) + this.footer(s);
      }
    }
    // Prose about it: in the section with its grammar first, then anywhere; a block whose first
    // code is the name before one only mentioning it
    const prose = (b) => b.kind !== 'grammar' && b.heads;
    const leads = (b) => prose(b) && b.heads[0] === name;
    const mentions = (b) => prose(b) && b.heads.includes(name);
    for (const test of [leads, mentions]) {
      for (const a of alternatives) {
        const b = a.section.blocks.find(test);
        if (b) return forms + this.text(b) + this.footer(a.section);
      }
    }
    for (const test of [leads, mentions]) {
      for (const s of this.sections) {
        const b = s.blocks.find(test);
        if (b) return forms + this.text(b) + this.footer(s);
      }
    }
    if (forms) return forms + this.footer(alternatives[0].section).trim();
    if (this.literals.has(name)) return code(name) + ': a ZGAL form';
    return null;
  }
}

// The plain text reference (build/docs/zgal.txt): the first paragraph with the name in head
// position, `(name` (or the keyword itself)
class TextDocs {
  constructor(text) {
    this.paragraphs = text.split(/\n[ \t]*\n/).map((p) => p.trim()).filter(Boolean);
  }

  lookup(name) {
    if (!name) return null;
    const quoted = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp((name.startsWith('#:') ? '(^|[\\s(])' : '\\(') + quoted + '(?=[\\s)]|$)');
    const p = this.paragraphs.find((x) => pattern.test(x));
    return p ? '```\n' + truncate(p) + '\n```\n\n*ZGAL reference (build/docs/zgal.txt)*' : null;
  }
}

function code(text) {
  return '`' + text + '`';
}

function escape(text) {
  return text.replace(/[\\`*_<>[\]#|]/g, '\\$&');
}

// The docs of the ZGAL checkout at root, read once per change of the file
class ReferenceDocs {
  constructor({ onError = () => {} } = {}) {
    this.cache = new Map();
    this.onError = onError;
  }

  // { lookup(name) } for the checkout, or null without a reference
  for(root) {
    const sources = [
      [path.join(root, 'dsl', 'docs', 'zgal.scrbl'), (t) => new ScribbleDocs(t)],
      [path.join(root, 'build', 'docs', 'zgal.txt'), (t) => new TextDocs(t)],
    ];
    for (const [file, make] of sources) {
      let stat;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      const cached = this.cache.get(file);
      if (cached && cached.mtime === stat.mtimeMs) {
        if (cached.docs) return cached.docs;
        continue;
      }
      let docs = null;
      try {
        docs = make(fs.readFileSync(file, 'utf8'));
      } catch (error) {
        this.onError(`can't read ${file} for hover docs: ${error.message}`);
      }
      this.cache.set(file, { mtime: stat.mtimeMs, docs });
      if (docs) return docs;
    }
    return null;
  }
}

module.exports = { ReferenceDocs, ScribbleDocs, TextDocs };
