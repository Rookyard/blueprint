/** Which functions a change touched, worked out from the text before and after. */
import type { SymbolId, TouchedSymbol } from '../../shared';
import { symbolId } from '../../shared';
import { scanGo } from './go/scan';
import { scanJava } from './java/scan';
import { isDeclarationFile, languageOf, tooMuch } from './languages';
import { scanPython } from './python/scan';
import { scanSwift } from './swift/scan';
import { Lines } from './text';
import { parseSource, readOutline } from './typescript/outline';

interface Piece {
  id: SymbolId;
  name: string;
  /** Its own code, without the code of boxes inside it, and without spaces. */
  code: string;
}

/**
 * Quick, never throws, and careful with half-written code: something is only called removed when
 * its name is really gone. A class or function counts as changed only when its own code changed,
 * not when something inside it did.
 */
export function touchedSymbols(
  path: string,
  beforeText: string | null,
  afterText: string | null,
): TouchedSymbol[] {
  if (beforeText === afterText) return [];
  try {
    const before = pieces(path, beforeText);
    const after = pieces(path, afterText);
    const old = new Map(before.list.map((piece) => [piece.id, piece]));
    const now = new Set(after.list.map((piece) => piece.id));
    const touched: TouchedSymbol[] = [];
    for (const { id, name, code } of after.list) {
      const was = old.get(id);
      if (!was) {
        if (!before.broken || !mentions(beforeText, name)) touched.push({ id, name, change: 'added' });
      } else if (was.code !== code) touched.push({ id, name, change: 'changed' });
    }
    for (const { id, name } of before.list) {
      if (now.has(id)) continue;
      if (after.broken && mentions(afterText, name)) continue;
      touched.push({ id, name, change: 'removed' });
    }
    return touched;
  } catch {
    // A file no parser can take is still listed in the timeline, only without its functions.
    return [];
  }
}

function mentions(text: string | null, name: string): boolean {
  const last = (name.split('.').pop() ?? name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text !== null && new RegExp(`(?<![\\w$])${last}(?![\\w$])`).test(text);
}

function pieces(path: string, text: string | null): { list: Piece[]; broken: boolean } {
  const language = languageOf(path);
  if (text === null || language === 'other' || tooMuch(text)) return { list: [], broken: false };
  let spans: Array<{ id: SymbolId; name: string; start: number; end: number; comment: number }>;
  let broken = false;
  if (language === 'python' || language === 'go' || language === 'java' || language === 'swift') {
    const python = (code: string) => scanPython(code, path.endsWith('.pyi'));
    const scan = { python, go: scanGo, java: scanJava, swift: scanSwift }[language];
    spans = scan(text).map((box) => ({
      id: symbolId(path, box.own),
      name: box.kind === 'method' ? box.own.replace(/~\d+/g, '') : box.name,
      start: box.start,
      end: box.end,
      comment: language === 'python' ? box.start : commentAbove(text, box.start),
    }));
  } else {
    const source = parseSource(path, text);
    const outline = readOutline(path, source);
    broken = outline.problem !== undefined;
    const lines = new Lines(text);
    const byId = new Map(outline.symbols.map((symbol) => [symbol.id, symbol]));
    spans = outline.symbols.map((symbol) => {
      const parent = symbol.parentId ? byId.get(symbol.parentId) : undefined;
      const start = lines.offset(symbol.range.start);
      return {
        id: symbol.id,
        name: symbol.kind === 'method' && parent ? `${parent.name}.${symbol.name}` : symbol.name,
        start,
        end: lines.offset(symbol.range.end),
        comment: commentAbove(text, start),
      };
    });
    if (isDeclarationFile(path) && spans.length > 3000) spans = [];
  }
  // Outer ones first, so what's inside can be cut out of them.
  const order = spans.map((span, index) => ({ ...span, index }));
  order.sort((a, b) => a.comment - b.comment || b.end - a.end || a.index - b.index);
  const list: Piece[] = new Array(spans.length);
  for (const [i, span] of order.entries()) {
    const parts: string[] = [];
    let from = span.comment;
    for (let j = i + 1; j < order.length; j++) {
      const inner = order[j]!;
      if (inner.comment >= span.end) break;
      if (inner.end > span.end || inner.comment < from) continue;
      parts.push(text.slice(from, inner.comment));
      from = inner.end;
    }
    parts.push(text.slice(from, span.end));
    // What separates two members belongs to neither.
    const code = parts
      .map((part) => part.replace(/\s+/g, ''))
      .join('')
      .replace(/[,;]+$/, '');
    list[span.index] = { id: span.id, name: span.name, code };
  }
  return { list, broken };
}

/** Where the comment that touches a declaration starts. */
function commentAbove(text: string, start: number): number {
  let at = start;
  for (;;) {
    let edge = at;
    while (edge > 0 && (text[edge - 1] === ' ' || text[edge - 1] === '\t')) edge--;
    if (edge === 0 || text[edge - 1] !== '\n') return at;
    const lineEnd = edge - 1;
    const lineStart = text.lastIndexOf('\n', lineEnd - 1) + 1;
    const line = text.slice(lineStart, lineEnd).trim();
    if (line.startsWith('//')) {
      at = lineStart + text.slice(lineStart, lineEnd).search(/\S/);
    } else if (line.endsWith('*/')) {
      const open = text.lastIndexOf('/*', lineEnd);
      if (open === -1) return at;
      const before = text.slice(text.lastIndexOf('\n', open) + 1, open);
      if (before.trim() !== '') return at;
      at = open;
    } else return at;
  }
}
