/** Works out what a diff shows: rows, folds, and the exact words that changed inside a line. */
import { Chunk } from '@codemirror/merge';
import { Text } from '@codemirror/state';

type Spans = Array<[number, number]>;
export type DiffRow =
  | { kind: 'same'; a: number; b: number }
  | { kind: 'removed'; a: number; words: Spans }
  | { kind: 'added'; b: number; words: Spans }
  /** Unchanged lines out of sight. `a` and `b` are the first hidden lines. */
  | { kind: 'fold'; a: number; b: number; count: number };

/** Unchanged lines kept in view around a change. */
const AROUND = 3;
/** Hiding fewer lines than this saves nothing. */
const WORTH_FOLDING = 4;

export interface DiffPlan {
  rows: DiffRow[];
  plus: number;
  minus: number;
}

function lineSpans(doc: Text, from: number, to: number, changes: Spans): Map<number, Spans> {
  const byLine = new Map<number, Spans>();
  for (const [start, end] of changes) {
    if (end <= start) continue;
    let position = from + start;
    const stop = Math.min(from + end, to, doc.length);
    while (position < stop) {
      const line = doc.lineAt(position);
      const until = Math.min(stop, line.to);
      if (until > position) {
        const list = byLine.get(line.number) ?? [];
        list.push([position - line.from, until - line.from]);
        byLine.set(line.number, list);
      }
      position = line.to + 1;
    }
  }
  // Marking most of a line says nothing, so then the whole line speaks for itself.
  for (const [number, spans] of byLine) {
    const length = doc.line(number).length;
    const marked = spans.reduce((sum, [a, b]) => sum + b - a, 0);
    if (marked > length * 0.7) byLine.delete(number);
  }
  return byLine;
}

/** Line numbers count from 1. Null means there was no file on that side. */
export function planDiff(before: string | null, after: string | null, fold = true): DiffPlan {
  const count = (text: string) => {
    const lines = text.split('\n');
    // The empty line after a trailing newline isn't a line to a person.
    return lines.length > 1 && lines.at(-1) === '' ? lines.length - 1 : lines.length;
  };
  if (before === null || after === null) {
    const text = before ?? after;
    if (text === null || text === '') return { rows: [], plus: 0, minus: 0 };
    const total = count(text);
    const rows = Array.from(
      { length: total },
      (_, i): DiffRow =>
        before === null ? { kind: 'added', b: i + 1, words: [] } : { kind: 'removed', a: i + 1, words: [] },
    );
    return { rows, plus: before === null ? total : 0, minus: before === null ? 0 : total };
  }
  if (before === after) return { rows: [], plus: 0, minus: 0 };

  const a = Text.of(before.split('\n'));
  const b = Text.of(after.split('\n'));
  const chunks = Chunk.build(a, b, { scanLimit: 600, timeout: 250 });
  const rows: DiffRow[] = [];
  let plus = 0;
  let minus = 0;
  let nextA = 1;
  let nextB = 1;
  const lastA = before.endsWith('\n') ? a.lines - 1 : a.lines;
  const lastB = after.endsWith('\n') ? b.lines - 1 : b.lines;

  const same = (total: number, edge: 'start' | 'middle' | 'end') => {
    const head = edge === 'start' ? 0 : AROUND;
    const tail = edge === 'end' ? 0 : AROUND;
    const hidden = total - head - tail;
    const folded = fold && hidden >= WORTH_FOLDING;
    for (let i = 0; i < total; i++) {
      if (folded && i === head) {
        rows.push({ kind: 'fold', a: nextA + i, b: nextB + i, count: hidden });
        i += hidden - 1;
      } else rows.push({ kind: 'same', a: nextA + i, b: nextB + i });
    }
    nextA += total;
    nextB += total;
  };

  chunks.forEach((chunk, index) => {
    let startA = chunk.fromA >= a.length + 1 ? a.lines + 1 : a.lineAt(Math.min(chunk.fromA, a.length)).number;
    let startB = chunk.fromB >= b.length + 1 ? b.lines + 1 : b.lineAt(Math.min(chunk.fromB, b.length)).number;
    const endA = chunk.toA > chunk.fromA ? a.lineAt(Math.min(chunk.endA, a.length)).number : startA - 1;
    const endB = chunk.toB > chunk.fromB ? b.lineAt(Math.min(chunk.endB, b.length)).number : startB - 1;
    // The last line counts as changed when only the line break after it did. Its words are the same.
    while (startA <= endA && startB <= endB && a.line(startA).text === b.line(startB).text) {
      startA++;
      startB++;
    }
    const gap = Math.max(0, Math.min(startA - nextA, startB - nextB));
    if (gap > 0) same(gap, index === 0 ? 'start' : 'middle');
    const both = endA >= startA && endB >= startB;
    const wordsA = both
      ? lineSpans(
          a,
          chunk.fromA,
          chunk.endA,
          chunk.changes.map((c) => [c.fromA, c.toA]),
        )
      : new Map<number, Spans>();
    const wordsB = both
      ? lineSpans(
          b,
          chunk.fromB,
          chunk.endB,
          chunk.changes.map((c) => [c.fromB, c.toB]),
        )
      : new Map<number, Spans>();
    for (let n = startA; n <= Math.min(endA, lastA); n++) {
      rows.push({ kind: 'removed', a: n, words: wordsA.get(n) ?? [] });
      minus++;
    }
    for (let n = startB; n <= Math.min(endB, lastB); n++) {
      rows.push({ kind: 'added', b: n, words: wordsB.get(n) ?? [] });
      plus++;
    }
    nextA = endA + 1;
    nextB = endB + 1;
  });
  const rest = Math.min(lastA - nextA + 1, lastB - nextB + 1);
  if (rest > 0) same(rest, 'end');
  return { rows, plus, minus };
}

export type DiffPair =
  | { left: Exclude<DiffRow, { kind: 'fold' }> | null; right: Exclude<DiffRow, { kind: 'fold' }> | null }
  | { fold: Extract<DiffRow, { kind: 'fold' }> };
/** The same rows for two columns: removed lines sit beside the lines that took their place. */
export function pairUp(rows: DiffRow[]): DiffPair[] {
  const pairs: DiffPair[] = [];
  let index = 0;
  while (index < rows.length) {
    const row = rows[index]!;
    if (row.kind === 'fold') {
      pairs.push({ fold: row });
      index++;
    } else if (row.kind === 'same') {
      pairs.push({ left: row, right: row });
      index++;
    } else {
      const removed: DiffRow[] = [];
      const added: DiffRow[] = [];
      while (rows[index]?.kind === 'removed') removed.push(rows[index++]!);
      while (rows[index]?.kind === 'added') added.push(rows[index++]!);
      for (let i = 0; i < Math.max(removed.length, added.length); i++) {
        const left = removed[i];
        const right = added[i];
        pairs.push({
          left: left && left.kind !== 'fold' ? left : null,
          right: right && right.kind !== 'fold' ? right : null,
        });
      }
    }
  }
  return pairs;
}
