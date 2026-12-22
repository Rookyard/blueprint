/** Plain helpers for taking code apart. No screen needed. */
import type { Part, ProjectGraph, Range, SymbolId, SymbolNode, Wire } from '../../../shared';
import { baseName, pathOfSymbol } from '../../../shared';

/** What gets taken apart: a box, or a whole file. */
export interface Subject {
  id: SymbolId;
  path: string;
  name: string;
  kind: SymbolNode['kind'];
  range: Range;
  /** Changes when the code or its place changes, so the parts are read again. */
  version: string;
  symbol: SymbolNode | null;
}
export function subjectOf(graph: ProjectGraph, id: SymbolId): Subject | null {
  const symbol = graph.symbols[id];
  if (symbol && symbol.kind !== 'file') {
    const { start, end } = symbol.range;
    const version = `${symbol.bodyHash}:${start.line}:${end.line}`;
    return {
      id,
      path: symbol.path,
      name: symbol.name,
      kind: symbol.kind,
      range: symbol.range,
      version,
      symbol,
    };
  }
  const path = pathOfSymbol(id);
  const file = graph.files[path];
  if (!file || id.includes('#')) return null;
  const hashes = file.symbols.map((s) => graph.symbols[s]?.bodyHash ?? '').join();
  return {
    id,
    path,
    name: baseName(path),
    kind: 'file',
    range: { start: { line: 1, column: 0 }, end: { line: Math.max(1, file.lines), column: 10_000 } },
    version: `${file.lines}:${hashes}`,
    symbol: null,
  };
}

const long = 24;
/** Long or busy code reads better in pieces. Offer it there, not on every three-line helper. */
export function isWorthIt(symbol: SymbolNode, wires: Wire[]): boolean {
  if (symbol.kind === 'type' || symbol.kind === 'value') return false;
  if (symbol.kind === 'file') return symbol.lines >= 40;
  if (symbol.lines >= long) return true;
  const calls = new Set(wires.filter((w) => w.kind !== 'extends').map((w) => w.to)).size;
  return symbol.lines >= 12 && calls >= 5;
}

/** Members of a class or file sit side by side. Everything else happens in order. */
export const inOrder = (subject: Pick<Subject, 'kind'>, parts: Part[]): boolean =>
  subject.kind !== 'class' && subject.kind !== 'file' && !parts.every((p) => p.kind === 'member');

export interface Slice {
  part: Part | null;
  from: number;
  to: number;
}
/** Cuts a range into strips, one per part, so that together they are every line of the code once. */
export function slicesOf(range: Range, parts: Part[]): Slice[] {
  const first = range.start.line;
  const last = range.end.line;
  const slices: Slice[] = [];
  let next = first;
  const sorted = [...parts].sort((a, b) => a.range.start.line - b.range.start.line);
  for (const part of sorted) {
    const to = Math.min(last, part.range.end.line);
    // Two parts on one line stay together.
    if (to < next) continue;
    slices.push({ part, from: next, to });
    next = to + 1;
  }
  if (next <= last) slices.push({ part: null, from: next, to: last });
  return slices;
}

const holds = (range: Range, box: SymbolNode): boolean =>
  box.range.start.line >= range.start.line && box.range.end.line <= range.end.line;

/** The box a part *is*, such as a handler inside a component or a function in a file. */
export function ownBox(part: Part, symbols: Record<SymbolId, SymbolNode>, path: string): SymbolNode | null {
  for (const id of [part.id, ...part.uses]) {
    const box = symbols[id];
    if (!box || box.path !== path || !holds(part.range, box)) continue;
    // Something small inside it doesn't make the part that thing.
    const before = box.range.start.line - part.range.start.line;
    if (before <= 2 && part.range.end.line - box.range.end.line <= 1) return box;
  }
  return null;
}

/** The boxes a part connects to outside itself, each once. */
export function usesOf(
  part: Part,
  symbols: Record<SymbolId, SymbolNode>,
  path: string,
  self: SymbolId,
  /** The parts inside are showing and name their own, so only what's left is said here. */
  open = false,
): SymbolNode[] {
  const uses = new Set(part.uses);
  if (open) for (const id of deepUses(part.children)) uses.delete(id);
  return [...uses]
    .filter((id) => id !== self && id !== part.id)
    .map((id) => symbols[id])
    .filter((box) => box !== undefined)
    .filter((box) => box.path !== path || !holds(part.range, box));
}
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/**
 * What to write on a piece. In a file or a class people look for the name, so it comes first and the
 * sentence after it. Elsewhere the sentence leads. Nothing is said twice.
 */
export function wordsFor(
  part: Part,
  own: SymbolNode | null,
  isMember: boolean,
): { name?: string; label?: string; nameFirst: boolean } {
  if (!own) return { label: part.label, nameFirst: false };
  const same = plain(part.label) === plain(own.name) || part.label.startsWith(own.name);
  if (isMember) return { name: own.name, label: same ? undefined : part.label, nameFirst: true };
  return { name: same ? undefined : own.name, label: part.label, nameFirst: false };
}

/**
 * True when what's inside a choice are the ways it can go. One `if` on its own has its steps right
 * inside: it either does them or goes straight on.
 */
export const hasBranches = (part: Part, isBranch = false): boolean =>
  part.kind === 'choice' &&
  !isBranch &&
  part.children.length > 1 &&
  part.children.every((c) => c.kind === 'choice') &&
  !/^(if|when|otherwise)\b/i.test(part.label);

const deepUses = (parts: Part[]): SymbolId[] => parts.flatMap((p) => [...p.uses, ...deepUses(p.children)]);

export const canGoDeeper = (box: SymbolNode, chain: SymbolId[]): boolean =>
  !chain.includes(box.id) && chain.length < 4 && box.kind !== 'type' && box.kind !== 'value' && box.lines > 1;

/** Parts that show what's inside them from the start: decisions and loops are the shape of the code. */
export function opensAtFirst(part: Part, depth: number): boolean {
  if (part.children.length === 0 || depth > 2) return false;
  return part.kind === 'choice' || part.kind === 'loop' || showsMarkup(part);
}
/** What a component shows is drawn as a small tree instead of as pieces. */
export const showsMarkup = (part: Part): boolean =>
  part.children.length > 0 && (part.kind === 'markup' || part.children.every((c) => c.kind === 'markup'));

export const linesOf = (range: Range): string =>
  range.start.line === range.end.line
    ? `line ${range.start.line}`
    : `lines ${range.start.line} to ${range.end.line}`;
/** The same for the margin of a drawing: "9", or "11 to 13". */
export const shortLines = (range: Range): string =>
  range.start.line === range.end.line ? String(range.start.line) : `${range.start.line} to ${range.end.line}`;
export const wholeLines = (range: Range): Range => ({
  start: { line: range.start.line, column: 0 },
  end: { line: range.end.line, column: 10_000 },
});
/** How many columns every line of a range starts with, tabs counted at their width. */
export function indentOf(text: string, range: Range, tab = 2): number {
  const lines = text.split('\n').slice(range.start.line - 1, range.end.line);
  const widths = lines
    .filter((l) => l.trim())
    .map((l) => (/^\s*/.exec(l)?.[0] ?? '').replace(/\t/g, ' '.repeat(tab)).length);
  return widths.length > 0 ? Math.min(...widths) : 0;
}
/** The code of a range with the shared indent taken off. */
export function codeOf(text: string, range: Range): string {
  const lines = text.split('\n').slice(range.start.line - 1, range.end.line);
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return lines.map((l) => l.slice(Number.isFinite(indent) ? indent : 0)).join('\n');
}

/** What to ask an agent when a part should become its own function. */
export const askToSplit = (part: Part, subject: Pick<Subject, 'name' | 'kind' | 'path'>): string =>
  `Make this part of ${subject.name} in ${subject.path} its own function: “${part.label}” (${linesOf(part.range)}). ` +
  `Give it a clear name, pass in only what it needs, and call it from ${subject.name}. What the code does should stay the same.`;
