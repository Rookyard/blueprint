/** Which functions a change touched, worked out from the text before and after. */
import type { SymbolId, SymbolNode, TouchedSymbol } from '../../shared';
import { symbolId } from '../../shared';
import { type AnalysisAssets, builtInAssets } from './assets';
import type { Language } from './language';
import { isDeclarationFile, isScript, languageFor, tooMuch } from './languages';
import { loadTree } from './load';
import type { ScannedBox } from './python/scan';
import { readerFor, startReaders } from './readers';
import { Lines } from './text';
import { parseSource, readOutline } from './typescript/outline';
import { piecesOf } from './web';

interface Piece {
  id: SymbolId;
  name: string;
  /** Its own code, without the code of boxes inside it, and without spaces. */
  code: string;
}

type Scan = (text: string, path: string) => ScannedBox[] & { broken?: boolean };

const scanFor = (path: string) => readerFor(languageFor(path)?.id ?? 'other')?.scan;

/** The same for every language, also for those whose parser has to be loaded first. */
export async function touchedIn(
  path: string,
  beforeText: string | null,
  afterText: string | null,
  assets: AnalysisAssets = builtInAssets,
): Promise<TouchedSymbol[]> {
  const language = languageFor(path, afterText ?? beforeText ?? undefined);
  const reader = language && readerFor(language.id);
  if (!reader || reader.scan) return touchedSymbols(path, beforeText, afterText);
  const parse = await loadTree(language.id, assets);
  const files = startReaders().get(language.id);
  return touchedSymbols(path, beforeText, afterText, (text) => {
    const { module } = files?.read(path, parse(text)) ?? {};
    const lines = new Lines(text);
    const pieces = module?.spare ? [...module.symbols, ...piecesOf(module)] : (module?.symbols ?? []);
    const boxes = pieces.map((symbol) => ({
      own: symbol.id.slice(path.length + 1),
      name:
        symbol.kind === 'method' ? sayMethod(symbol, module?.symbols ?? [], language.joiner) : symbol.name,
      kind: 'function' as const,
      start: lines.offset(symbol.range.start),
      end: lines.offset(symbol.range.end),
    }));
    return Object.assign(boxes, { broken: module?.problem !== undefined });
  });
}
const sayMethod = ({ name, parentId }: SymbolNode, all: SymbolNode[], joiner = '.') => {
  const parent = all.find((symbol) => symbol.id === parentId);
  return parent ? `${parent.name}${joiner}${name}` : name;
};

/**
 * Quick, never throws, and careful with half-written code: something is only called removed when
 * its name is really gone. A class or function counts as changed only when its own code changed,
 * not when something inside it did.
 */
export function touchedSymbols(
  path: string,
  beforeText: string | null,
  afterText: string | null,
  scan: Scan | undefined = scanFor(path),
): TouchedSymbol[] {
  if (beforeText === afterText) return [];
  try {
    const before = pieces(path, beforeText, scan);
    const after = pieces(path, afterText, scan);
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
  const last = (name.split(/\.|::/).pop() ?? name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text !== null && new RegExp(`(?<![\\w$])${last}(?![\\w$])`).test(text);
}

function pieces(path: string, text: string | null, scan?: Scan): { list: Piece[]; broken: boolean } {
  if (text === null || tooMuch(text) || (!scan && !isScript(path))) return { list: [], broken: false };
  let spans: Array<{ id: SymbolId; name: string; start: number; end: number; comment: number }>;
  let broken = false;
  if (scan) {
    const boxes = scan(text, path);
    const signs = languageFor(path, text)?.comments ?? {};
    broken = boxes.broken ?? false;
    spans = boxes.map((box) => ({
      id: symbolId(path, box.own),
      name: box.kind === 'method' ? box.own.replace(/~\d+/g, '') : box.name,
      start: box.start,
      end: box.end,
      comment: box.comment ?? commentAbove(text, box.start, signs),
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
        comment: commentAbove(text, start, { line: '//', block: ['/*', '*/'] }),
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
function commentAbove(text: string, start: number, { line: sign, block }: Language['comments']): number {
  let at = start;
  for (;;) {
    let edge = at;
    while (edge > 0 && (text[edge - 1] === ' ' || text[edge - 1] === '\t')) edge--;
    if (edge === 0 || text[edge - 1] !== '\n') return at;
    const lineEnd = edge - 1;
    const lineStart = text.lastIndexOf('\n', lineEnd - 1) + 1;
    const line = text.slice(lineStart, lineEnd).trim();
    if (sign && line.startsWith(sign)) {
      at = lineStart + text.slice(lineStart, lineEnd).search(/\S/);
    } else if (block && line.endsWith(block[1])) {
      const open = text.lastIndexOf(block[0], lineEnd);
      if (open === -1) return at;
      const before = text.slice(text.lastIndexOf('\n', open) + 1, open);
      if (before.trim() !== '') return at;
      at = open;
    } else return at;
  }
}
