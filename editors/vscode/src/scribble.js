// Reading the reference's Scribble source (dsl/docs/zgal.scrbl) into sections of blocks with
// Markdown text, for hover docs. A reader for the subset of Racket's at-expressions the reference
// uses: @cmd[racket arguments]{text body}, @(racket expression), @; comments. Examples and other
// @(...) expressions (computed when the document builds) are dropped. Independent of the vscode API.
'use strict';

const identifierChar = /[^\s()[\]{}"@;,'`|]/;

// ---- Reader ----------------------------------------------------------------------------------
// Text-mode nodes: strings and at-forms. An at-form is { type: 'at', cmd, args, body }: cmd null for
// @(...) (args then holds the expression), args a list of datums or null, body a list of nodes or
// null. Datums: { type: 'list', open, items }, { type: 'string', value }, { type: 'atom', text },
// { type: 'quote', datum } and at-forms.

class Reader {
  constructor(text) {
    this.text = text;
    this.i = 0;
  }

  error(message) {
    const line = this.text.slice(0, this.i).split('\n').length;
    return new Error(`zgal.scrbl:${line}: ${message}`);
  }

  // Text until the matching '}' (inside a body) or the end, with balanced braces kept as text
  readText(inBody) {
    const nodes = [];
    let buffer = '';
    let depth = 0;
    const flush = () => {
      if (buffer) nodes.push(buffer);
      buffer = '';
    };
    while (this.i < this.text.length) {
      const c = this.text[this.i];
      if (c === '@') {
        const node = this.readAt();
        if (node === undefined) continue; // a comment
        if (typeof node === 'string') buffer += node;
        else {
          flush();
          nodes.push(node);
        }
        continue;
      }
      if (inBody && c === '}') {
        if (depth === 0) {
          this.i++;
          flush();
          return nodes;
        }
        depth--;
      } else if (inBody && c === '{') depth++;
      buffer += c;
      this.i++;
    }
    if (inBody) throw this.error('unterminated {');
    flush();
    return nodes;
  }

  // At '@': an at-form, a string (a lone @), or undefined for a comment
  readAt() {
    const t = this.text;
    this.i++;
    if (t[this.i] === ';') {
      this.i++;
      if (t[this.i] === '{') {
        this.i++;
        this.readText(true);
      } else {
        const end = t.indexOf('\n', this.i);
        this.i = end < 0 ? t.length : end + 1;
        // A line comment also takes the next line's indentation
        while (t[this.i] === ' ' || t[this.i] === '\t') this.i++;
      }
      return undefined;
    }
    if (t[this.i] === '(') {
      return { type: 'at', cmd: null, args: [this.readDatum()], body: null };
    }
    let cmd = '';
    while (this.i < t.length && identifierChar.test(t[this.i])) cmd += t[this.i++];
    if (!cmd && t[this.i] !== '[' && t[this.i] !== '{') return '@';
    let args = null;
    let body = null;
    if (t[this.i] === '[') {
      this.i++;
      args = this.readData(']');
    }
    if (t[this.i] === '{') {
      this.i++;
      body = this.readText(true);
    }
    return { type: 'at', cmd, args, body };
  }

  skipSpace() {
    const t = this.text;
    for (;;) {
      while (this.i < t.length && /\s/.test(t[this.i])) this.i++;
      if (t[this.i] === ';') {
        const end = t.indexOf('\n', this.i);
        this.i = end < 0 ? t.length : end + 1;
      } else if (t.startsWith('#|', this.i)) {
        const end = t.indexOf('|#', this.i);
        this.i = end < 0 ? t.length : end + 2;
      } else return;
    }
  }

  // Datums until `close`
  readData(close) {
    const items = [];
    for (;;) {
      this.skipSpace();
      if (this.i >= this.text.length) throw this.error(`expected ${close}`);
      if (this.text[this.i] === close) {
        this.i++;
        return items;
      }
      items.push(this.readDatum());
    }
  }

  readDatum() {
    this.skipSpace();
    const t = this.text;
    const c = t[this.i];
    const closing = { '(': ')', '[': ']', '{': '}' };
    if (c in closing) {
      this.i++;
      return { type: 'list', open: c, items: this.readData(closing[c]) };
    }
    if (c === ')' || c === ']' || c === '}') throw this.error(`unexpected ${c}`);
    if (c === '"') {
      let value = '';
      this.i++;
      while (this.i < t.length && t[this.i] !== '"') {
        if (t[this.i] === '\\') {
          this.i++;
          value += { n: '\n', t: '\t' }[t[this.i]] ?? t[this.i];
        } else value += t[this.i];
        this.i++;
      }
      this.i++;
      return { type: 'string', value };
    }
    if (c === '@') {
      const node = this.readAt();
      return node === undefined ? this.readDatum() : typeof node === 'string' ? { type: 'atom', text: node } : node;
    }
    if (c === "'" || c === '`' || c === ',') {
      this.i++;
      return { type: 'quote', prefix: c, datum: this.readDatum() };
    }
    let text = '';
    if (t.startsWith('#\\', this.i)) {
      text = t.slice(this.i, this.i + 3);
      this.i += 3;
    }
    while (this.i < t.length && /[^\s()[\]{}"]/.test(t[this.i]) && !(t[this.i] === ';' && text)) text += t[this.i++];
    if (!text) throw this.error(`unexpected ${c}`);
    return { type: 'atom', text };
  }
}

function read(text) {
  return new Reader(text).readText(false);
}

// ---- Printing and rendering ------------------------------------------------------------------

// A datum as Racket text (code, e.g. a grammar production or @racket[...]'s argument)
function printDatum(d) {
  switch (d.type) {
    case 'list': {
      const close = { '(': ')', '[': ']', '{': '}' }[d.open];
      return d.open + d.items.map(printDatum).join(' ') + close;
    }
    case 'string':
      return JSON.stringify(d.value);
    case 'atom':
      return d.text;
    case 'quote':
      return d.prefix + printDatum(d.datum);
    case 'at':
      if (d.cmd === 'code:line' || d.cmd === null) return (d.args || []).map(printDatum).join(' ');
      return plain([d]);
  }
  return '';
}

// Nodes as plain text (no Markdown), e.g. inside @tt
function plain(nodes, context = {}) {
  let out = '';
  for (const n of nodes || []) {
    if (typeof n === 'string') out += n;
    else if (n.type === 'at') {
      if (n.cmd === 'racket') out += (n.args || []).map(printDatum).join(' ');
      else if (n.cmd === 'secref') out += secrefTitle(n, context);
      else if (n.body) out += plain(n.body, context);
      else if (n.args && n.cmd !== null) out += n.args.map((a) => (a.type === 'string' ? a.value : printDatum(a))).join(' ');
    } else out += printDatum(n);
  }
  return out;
}

function secrefTitle(n, context) {
  const tag = n.args && n.args[0] && n.args[0].type === 'string' ? n.args[0].value : '';
  return (context.titles && context.titles.get(tag)) || tag;
}

function code(text) {
  text = text.replace(/\s+/g, ' ').trim();
  const fence = text.includes('`') ? '``' : '`';
  return fence + (fence.length > 1 ? ' ' : '') + text + (fence.length > 1 ? ' ' : '') + fence;
}

function escapeMarkdown(text) {
  return text.replace(/[\\`*_<>[\]#|]/g, '\\$&');
}

// Inline nodes as Markdown
function markdown(nodes, context = {}) {
  let out = '';
  for (const n of nodes || []) {
    if (typeof n === 'string') {
      out += escapeMarkdown(n.replace(/\s+/g, ' '));
      continue;
    }
    if (n.type === 'string') {
      out += escapeMarkdown(n.value);
      continue;
    }
    if (n.type !== 'at') continue;
    switch (n.cmd) {
      case 'racket':
        out += code((n.args || []).map(printDatum).join(' '));
        break;
      case 'tt':
      case 'literal':
        out += n.cmd === 'tt' ? code(plain(n.body, context)) : escapeMarkdown(plain(n.body, context));
        break;
      case 'bold':
        out += '**' + markdown(n.body, context).trim() + '**';
        break;
      case 'italic':
      case 'emph':
        out += '*' + markdown(n.body, context).trim() + '*';
        break;
      case 'secref':
        out += '*' + escapeMarkdown(secrefTitle(n, context)) + '*';
        break;
      case 'hyperlink': {
        const url = n.args && n.args[0] && n.args[0].type === 'string' ? n.args[0].value : '';
        out += `[${markdown(n.body, context).trim()}](${url})`;
        break;
      }
      case 'itemlist':
        out += '\n' + items(n).map((i) => '- ' + markdown(i.body, context).trim()).join('\n') + '\n';
        break;
      case null:
        break; // computed when the document builds (examples, tables of built-ins)
      default:
        if (n.body) out += markdown(n.body, context);
    }
  }
  return out;
}

function items(itemlist) {
  return (itemlist.args || []).filter((d) => d.type === 'at' && d.cmd === 'item');
}

// ---- Structure -------------------------------------------------------------------------------
// The document as sections ({ title, tag, level, blocks }) of blocks: { kind: 'paragraph' |
// 'item' | 'row' | 'grammar' | 'code', nodes (inline nodes) or grammar ({ literals, productions:
// [{ name, alternatives: [text] }] }) }.

const headings = { title: 0, section: 1, subsection: 2, subsubsection: 3 };

function structure(nodes) {
  const titles = new Map();
  for (const n of nodes) {
    if (n.type === 'at' && n.cmd in headings) {
      const tag = tagOf(n);
      if (tag) titles.set(tag, plain(n.body).trim());
    }
  }
  const context = { titles };
  const sections = [];
  let section = { title: '', tag: null, level: 0, blocks: [] };
  sections.push(section);
  let paragraph = [];
  const flush = () => {
    if (paragraph.some((p) => (typeof p === 'string' ? p.trim() : true))) section.blocks.push({ kind: 'paragraph', nodes: paragraph, section });
    paragraph = [];
  };
  for (const n of nodes) {
    if (typeof n === 'string') {
      const parts = n.split(/\n[ \t]*\n/);
      parts.forEach((part, k) => {
        if (k > 0) flush();
        paragraph.push(part);
      });
      continue;
    }
    if (n.cmd in headings) {
      flush();
      section = { title: plain(n.body, context).trim(), heading: n.body, tag: tagOf(n), level: headings[n.cmd], blocks: [] };
      sections.push(section);
      continue;
    }
    if (n.cmd === 'itemlist') {
      flush();
      for (const item of items(n)) section.blocks.push({ kind: 'item', nodes: item.body || [], section });
      continue;
    }
    if (n.cmd === 'racketgrammar' || n.cmd === 'racketgrammar*') {
      flush();
      section.blocks.push({ kind: 'grammar', grammar: grammar(n), section });
      continue;
    }
    if (n.cmd === 'tabular') {
      flush();
      for (const row of tableRows(n)) section.blocks.push({ kind: 'row', nodes: row, section });
      continue;
    }
    if (n.cmd === 'verbatim' || n.cmd === 'racketblock') {
      flush();
      section.blocks.push({ kind: 'code', text: n.body ? plain(n.body, context) : (n.args || []).map(printDatum).join('\n'), section });
      continue;
    }
    if (n.cmd === null || n.cmd === 'table-of-contents') continue;
    paragraph.push(n);
  }
  flush();
  return { sections, context };
}

function tagOf(n) {
  if (!n.args) return null;
  const k = n.args.findIndex((d) => d.type === 'atom' && d.text === '#:tag');
  return k >= 0 && n.args[k + 1] && n.args[k + 1].type === 'string' ? n.args[k + 1].value : null;
}

// @racketgrammar[#:literals (lit ...) id form ...] or @racketgrammar*[#:literals (...) [id form ...] ...]
function grammar(n) {
  const args = [...(n.args || [])];
  let literals = [];
  for (let k = 0; k < args.length; k++) {
    if (args[k].type === 'atom' && args[k].text === '#:literals') {
      literals = (args[k + 1].items || []).map((d) => printDatum(d));
      args.splice(k, 2);
      k--;
    }
  }
  const production = (list) => ({ name: printDatum(list[0]), alternatives: list.slice(1).map(printDatum) });
  const productions = n.cmd === 'racketgrammar' ? [production(args)] : args.filter((d) => d.type === 'list').map((d) => production(d.items));
  return { literals, productions };
}

// A @tabular's rows ((list cell ...) ...), each as inline nodes "cell — cell — cell"
function tableRows(n) {
  const rows = [];
  for (const arg of n.args || []) {
    if (arg.type !== 'list') continue;
    const [head, ...rest] = arg.items;
    if (!head || head.type !== 'atom' || head.text !== 'list') continue;
    if (rest.every((r) => r.type === 'list')) {
      for (const r of rest) if (r.items[0] && r.items[0].type === 'atom' && r.items[0].text === 'list') rows.push(cells(r.items.slice(1)));
    } else rows.push(cells(rest));
  }
  return rows;
}

function cells(list) {
  const nodes = [];
  list.forEach((c, k) => {
    if (k > 0) nodes.push(k === 1 ? ': ' : ', ');
    nodes.push(c.type === 'string' ? c.value : c);
  });
  return nodes;
}

module.exports = { read, structure, markdown, plain, printDatum };
