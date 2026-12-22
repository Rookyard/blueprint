/** Small helpers for text that every reader in this folder shares. */
import type { Position, Range } from '../../shared';

/** 53 bits, so two different functions in one project practically never collide. */
export function hashText(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Hands out names that stay the same between readings: `add`, `add~2`, `add~3`. */
export class Names {
  private seen = new Map<string, number>();
  take(name: string): string {
    const count = (this.seen.get(name) ?? 0) + 1;
    this.seen.set(name, count);
    return count > 1 ? `${name}~${count}` : name;
  }
}

/** The first sentence of a comment, on one line. */
export function firstSentence(comment: string): string | undefined {
  const paragraph = comment.trim().split(/\n\s*\n/)[0] ?? '';
  const flat = paragraph.replace(/\s+/g, ' ').trim();
  if (!flat) return undefined;
  // "e.g. this" and "v1.2" are not the end of a sentence.
  const end = flat.search(/(?<!\b(?:e\.g|i\.e|etc|vs|cf|no|approx))[.!?](?=\s+["'(`]?[A-Z0-9]|$)/);
  const sentence = end === -1 ? flat : flat.slice(0, end + 1);
  return sentence.length > 220 ? `${sentence.slice(0, 217).trimEnd()}...` : sentence;
}

/** Counts lines the way editors do. */
export function countLines(text: string): number {
  let lines = 1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lines++;
  return lines;
}

/** Turns places in a text into lines and columns, and back. */
export class Lines {
  private starts: number[] = [0];
  constructor(private text: string) {
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) this.starts.push(i + 1);
  }
  get count() {
    return this.starts.length;
  }
  at(offset: number): Position {
    let low = 0;
    let high = this.starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.starts[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: offset - this.starts[low]! };
  }
  range(start: number, end: number): Range {
    return { start: this.at(start), end: this.at(end) };
  }
  offset(position: Position): number {
    const line = Math.min(Math.max(position.line, 1), this.starts.length) - 1;
    const start = this.starts[line]!;
    const next = this.starts[line + 1];
    const end = next === undefined ? this.text.length : next - 1;
    return Math.min(start + Math.max(position.column, 0), end);
  }
}

export const isBefore = (a: Position, b: Position) =>
  a.line < b.line || (a.line === b.line && a.column < b.column);
/** The end counts as inside, so a cursor right behind a name is still on it. */
export const contains = (range: Range, position: Position) =>
  !isBefore(position, range.start) && !isBefore(range.end, position);
export const sameRange = (a: Range, b: Range) =>
  a.start.line === b.start.line &&
  a.start.column === b.start.column &&
  a.end.line === b.end.line &&
  a.end.column === b.end.column;

/** Cuts long text at a word and says so. */
export function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 3);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}...`;
}
