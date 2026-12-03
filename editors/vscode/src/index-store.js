// The last good index (the compiler's --index-out JSON, documented in the reference) of each
// checked file, and lookups across them: what's at a position, a definition's references. An
// index covers the checked file and every file it imports, so a file that was never checked itself
// resolves through a file importing it. For each file the freshest index covering it answers.
// Positions are the index's: lines and columns from 1. Independent of the vscode API.
'use strict';

const key = (d) => `${d.file}:${d.line}:${d.column}:${d.name}`;

class IndexStore {
  constructor() {
    this.entries = new Map(); // checked file -> { index, files, serial }
    this.serial = 0;
  }

  // Keeps the index of a check of `file` (replacing the previous one)
  set(file, index) {
    if (!index || index.version !== 1) return;
    const files = new Set([index.file]);
    for (const list of [index.definitions, index.references, index.imports]) for (const e of list) files.add(e.file);
    this.entries.set(file, { index, files, serial: ++this.serial });
  }

  delete(file) {
    this.entries.delete(file);
  }

  // The freshest index covering the file, or null
  indexFor(file) {
    let best = null;
    for (const e of this.entries.values()) if (e.files.has(file) && (!best || e.serial > best.serial)) best = e;
    return best && best.index;
  }

  // What's at file:line:column: { kind: 'definition' | 'reference', definition, range } or
  // { kind: 'import', target, range }, or null. range is { file, line, column, length }.
  at(file, line, column) {
    const index = this.indexFor(file);
    if (!index) return null;
    const covers = (e) => e.file === file && e.line === line && column >= e.column && column <= e.column + e.length;
    for (const i of index.imports) if (covers(i)) return { kind: 'import', target: i.target, range: i };
    for (const r of index.references) if (covers(r)) return { kind: 'reference', definition: index.definitions[r.definition], range: r };
    for (const d of index.definitions) if (covers(d)) return { kind: 'definition', definition: d, range: d };
    return null;
  }

  // The definition's references (and itself, with includeDeclaration) in every file an index
  // covers, each file's from its freshest index, as { file, line, column, length }
  references(definition, { includeDeclaration = false } = {}) {
    const wanted = key(definition);
    const files = new Set();
    for (const e of this.entries.values()) for (const f of e.files) files.add(f);
    const found = [];
    for (const file of files) {
      const index = this.indexFor(file);
      const ids = new Set(index.definitions.filter((d) => key(d) === wanted).map((d) => d.id));
      if (includeDeclaration) for (const d of index.definitions) if (d.file === file && ids.has(d.id)) found.push(d);
      for (const r of index.references) if (r.file === file && ids.has(r.definition)) found.push(r);
    }
    const seen = new Set();
    return found
      .filter((r) => {
        const k = `${r.file}:${r.line}:${r.column}`;
        return !seen.has(k) && seen.add(k);
      })
      .map(({ file, line, column, length }) => ({ file, line, column, length }));
  }
}

module.exports = { IndexStore };
