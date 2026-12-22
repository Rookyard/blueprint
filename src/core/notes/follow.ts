/**
 * Finding the same piece of code again after it was renamed, moved or edited. Pure functions over
 * plain data: the service decides what to compare, this file decides what's the same.
 */
import type { SymbolId, SymbolKind, SymbolNode } from '../../shared';

/** What a function looked like at one moment, without its text. */
export interface Print {
  /** The blueprint's own hash. */
  hash: string;
  /** Hash of the code with the function's own name taken out, so a rename doesn't change it. */
  shape?: string;
  /** A sample of three-word pieces of the code, to tell how alike two versions are. */
  sample?: string;
}
export interface Seen extends Print {
  /** `Cart.add` */
  name: string;
  kind: SymbolKind;
  line: number;
  lines: number;
}
/** Kept with every note about a function. */
export interface CodeAnchor {
  /** As it was when the note was written. Decides whether the note is still up to date. */
  written: Print;
  /** As it was the last time we looked. Used to find it again. */
  seen: Seen;
}

const SAMPLE = 32;

/** 53-bit string hash (cyrb53). Quick, stable between versions, and not for secrets. */
export function hashText(text: string, seed = 0): number {
  let a = 0xdeadbeef ^ seed;
  let b = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}

/** Cuts a symbol's code out of its file. Null when the text isn't the one the blueprint read. */
export function codeOf(text: string, symbol: SymbolNode): string | null {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const at = (p: { line: number; column: number }) => (starts[p.line - 1] ?? text.length) + p.column;
  const { range, nameRange, name } = symbol;
  if (range.end.line > starts.length) return null;
  const written = text.slice(at(nameRange.start), at(nameRange.end));
  if (/^[\w$]+$/.test(name) && /^[\w$]+$/.test(written) && written !== name) return null;
  const code = text.slice(at(range.start), at(range.end));
  return code.trim() === '' ? null : code;
}

export function printOf(symbol: SymbolNode, code: string | null): Print {
  if (code === null) return { hash: symbol.bodyHash };
  const words = (code.match(/[\w$]+|[^\s\w$]/g) ?? []).map((w) => (w === symbol.name ? '@' : w));
  // `export`, a trailing comma or a semicolon isn't a change anyone wrote a note about.
  while (words[0] === 'export' || words[0] === 'default') words.shift();
  const plain = words.filter((w, i) => w !== ';' && !(w === ',' && /^[)\]}]$/.test(words[i + 1] ?? '')));
  const pieces = new Set<number>();
  for (let i = 0; i + 2 < plain.length; i++) {
    pieces.add(hashText(`${plain[i]} ${plain[i + 1]} ${plain[i + 2]}`) % 0x7fffffff);
  }
  const sample = [...pieces].sort((a, b) => a - b).slice(0, SAMPLE);
  return {
    hash: symbol.bodyHash,
    shape: hashText(plain.join(' ')).toString(36),
    sample: sample.map((n) => n.toString(36)).join('.'),
  };
}
export const seenOf = (symbol: SymbolNode, print: Print): Seen => ({
  ...print,
  name: symbol.id.slice(symbol.id.indexOf('#') + 1),
  kind: symbol.kind,
  line: symbol.range.start.line,
  lines: symbol.lines,
});

/** 0 for nothing in common, 1 for the same code. Null when there's nothing to compare. */
export function likeness(a: string | undefined, b: string | undefined): number | null {
  if (!a || !b) return null;
  const left = new Set(a.split('.').map((n) => Number.parseInt(n, 36)));
  const right = new Set(b.split('.').map((n) => Number.parseInt(n, 36)));
  // The smallest pieces of both together are a fair sample of all the pieces of both.
  const together = [...new Set([...left, ...right])].sort((x, y) => x - y).slice(0, SAMPLE);
  return together.filter((n) => left.has(n) && right.has(n)).length / together.length;
}

export const samePrint = (written: Print, now: Print): boolean =>
  written.hash === now.hash || (written.shape !== undefined && written.shape === now.shape);

export interface Candidate {
  symbol: SymbolNode;
  print: Print;
  /** It appeared about when the other one went away. `maybe`: the app was closed at the time. */
  isNew: boolean | 'maybe';
}

const family = (kind: SymbolKind) => (kind === 'class' || kind === 'type' ? kind : 'code');
const lastName = (name: string) => name.replace(/~\d+$/, '').split('.').at(-1) ?? name;

/**
 * How sure we are that a candidate is the thing a note was about. 0 means no.
 * The order matters more than the numbers: the same code, then the same name, then alike code.
 */
export function score(seen: Seen, from: SymbolId, candidate: Candidate): number {
  const { symbol, print, isNew } = candidate;
  if (family(seen.kind) !== family(symbol.kind)) return 0;
  const samePath = from.slice(0, from.indexOf('#')) === symbol.path;
  const sameName = lastName(seen.name) === symbol.name;
  const near = Math.max(0, 1 - Math.abs(seen.line - symbol.range.start.line) / 200);
  const close = (samePath ? 30 : 0) + near * 10;
  const alike = likeness(seen.sample, print.sample);

  if (samePrint(seen, print)) {
    // Two one-line helpers can be the same by chance.
    const pieces = seen.sample?.split('.').length ?? 0;
    const telling = pieces >= 8 || sameName || (samePath && isNew);
    return telling && (sameName || isNew || samePath) ? 900 + (sameName ? 50 : 0) + close : 0;
  }
  if (sameName) {
    if (alike === null) return isNew ? 500 + close : 0;
    if (alike >= 0.3) return 500 + alike * 300 + close;
    return isNew && samePath ? 420 + close : 0;
  }
  if (!isNew || alike === null) return 0;
  const enough = isNew === 'maybe' ? 0.7 : samePath ? 0.5 : 0.8;
  return alike >= enough && (samePath || alike >= 0.8) ? 200 + alike * 300 + close : 0;
}

/**
 * Pairs up things that went away with things that are there now. Each one is used once, and the
 * surest pairs go first, so two functions renamed in one go don't swap their notes.
 */
export function pairUp(
  gone: Array<{ id: SymbolId; seen: Seen }>,
  candidates: Candidate[],
): Map<SymbolId, Candidate> {
  const pairs = gone.flatMap(({ id, seen }) =>
    candidates.map((candidate) => ({ id, candidate, points: score(seen, id, candidate) })),
  );
  pairs.sort((a, b) => b.points - a.points);
  const found = new Map<SymbolId, Candidate>();
  const taken = new Set<SymbolId>();
  for (const { id, candidate, points } of pairs) {
    if (points === 0) break;
    if (found.has(id) || taken.has(candidate.symbol.id)) continue;
    found.set(id, candidate);
    taken.add(candidate.symbol.id);
  }
  return found;
}

/** Shared names out of all names, for telling whether a file is the same file somewhere else. */
export function overlap(a: string[], b: string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  const all = new Set([...left, ...right]);
  return all.size === 0 ? 0 : [...left].filter((n) => right.has(n)).length / all.size;
}
