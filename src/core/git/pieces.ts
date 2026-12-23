/**
 * The pieces of a change, and choosing some of their lines. Text here is one letter per byte, so a file
 * comes out exactly as it went in, whatever its encoding and line endings are.
 */
import type { GitPiece } from '../../shared';
import { decode } from '../files/text';

export interface RawLine {
  kind: 'same' | 'added' | 'removed';
  /** Without its line break, but with a `\r` when it has one. */
  raw: string;
  bare?: boolean;
}
export interface RawPiece {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  heading: string;
  lines: RawLine[];
}
export interface RawChange {
  pieces: RawPiece[];
  binary: boolean;
  /** The mode a new file has. */
  mode?: string;
}

/** `git diff` of one file. The counts in each `@@` line say how long it is, whatever the lines look like. */
export function readPieces(text: string): RawChange {
  const change: RawChange = { pieces: [], binary: false };
  const lines = text.split('\n');
  let i = 0;
  for (; i < lines.length && !(lines[i] as string).startsWith('@@ '); i++) {
    const line = lines[i] as string;
    if (/^(Binary files |GIT binary patch)/.test(line)) change.binary = true;
    const mode = /^new file mode (\d+)/.exec(line);
    if (mode) change.mode = mode[1];
  }
  while (i < lines.length) {
    const head = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(lines[i] as string);
    if (!head) {
      i++;
      continue;
    }
    i++;
    const piece: RawPiece = {
      oldStart: Number(head[1]),
      oldLines: Number(head[2] ?? 1),
      newStart: Number(head[3]),
      newLines: Number(head[4] ?? 1),
      heading: (head[5] ?? '').trim(),
      lines: [],
    };
    let old = piece.oldLines;
    let now = piece.newLines;
    while (i < lines.length && (old > 0 || now > 0 || (lines[i] as string).startsWith('\\'))) {
      const line = lines[i++] as string;
      if (line.startsWith('\\')) {
        const last = piece.lines.at(-1);
        if (last) last.bare = true;
        continue;
      }
      const kind = line[0] === '+' ? 'added' : line[0] === '-' ? 'removed' : 'same';
      if (kind !== 'added') old--;
      if (kind !== 'removed') now--;
      piece.lines.push({ kind, raw: line.slice(1) });
    }
    change.pieces.push(piece);
  }
  return change;
}

export const bytesOf = (raw: string): Uint8Array => {
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
};
// biome-ignore lint/suspicious/noControlCharactersInRegex: everything that's the same in every encoding
const plain = /^[\x00-\x7f]*$/;
const loose = new TextDecoder();
function textOf(raw: string): string {
  const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
  if (plain.test(line)) return line;
  const bytes = bytesOf(line);
  return decode(bytes)?.raw ?? loose.decode(bytes);
}

/** Short, and the same on every computer. Not for secrets. */
function markOf(text: string): string {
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

/** For the screen. Ids go by what the lines are, not where, so they stay when something above changes. */
export function toPieces(raw: RawPiece[]): GitPiece[] {
  const seen = new Map<string, number>();
  return raw.map((piece) => {
    const mark = markOf(piece.lines.map((l) => `${l.kind[0]}${l.bare ? '!' : ''}${l.raw}`).join('\n'));
    const times = (seen.get(mark) ?? 0) + 1;
    seen.set(mark, times);
    let old = piece.oldStart;
    let now = piece.newStart;
    return {
      id: times === 1 ? mark : `${mark}-${times}`,
      oldStart: piece.oldStart,
      oldLines: piece.oldLines,
      newStart: piece.newStart,
      newLines: piece.newLines,
      ...(piece.heading ? { inside: textOf(piece.heading) } : {}),
      lines: piece.lines.map((line) => ({
        kind: line.kind,
        text: textOf(line.raw),
        ...(line.kind === 'added' ? {} : { old: old++ }),
        ...(line.kind === 'removed' ? {} : { new: now++ }),
        ...(line.bare ? { bare: true } : {}),
      })),
    };
  });
}

/** One piece that adds everything, for a file git doesn't follow yet. */
export function wholePiece(raw: string): RawPiece[] {
  if (raw === '') return [];
  const lines = splitLines(raw);
  return [
    {
      oldStart: 0,
      oldLines: 0,
      newStart: 1,
      newLines: lines.length,
      heading: '',
      lines: lines.map((line) => ({ kind: 'added', ...line })),
    },
  ];
}
function splitLines(raw: string): Array<{ raw: string; bare?: boolean }> {
  if (raw === '') return [];
  const parts = raw.split('\n');
  const last = parts.pop() as string;
  const lines: Array<{ raw: string; bare?: boolean }> = parts.map((line) => ({ raw: line }));
  if (last !== '') lines.push({ raw: last, bare: true });
  return lines;
}

/**
 * Takes some changed lines from one side to the other and leaves everything else as it is.
 *
 * `base` is a whole file: the old one, to bring chosen lines in, or the new one, to take them back out.
 * Null when the file isn't what the pieces were made from.
 */
export function carryLines(
  base: string,
  pieces: RawPiece[],
  side: 'old' | 'new',
  isPicked: (piece: number, line: number) => boolean,
): string | null {
  const lines = splitLines(base);
  const leaving = side === 'old' ? 'removed' : 'added';
  const out: Array<{ raw: string; bare?: boolean }> = [];
  const isWindows = lines.length > 0 && lines.filter((l) => l.raw.endsWith('\r')).length * 2 > lines.length;
  // Git keeps such a file without its `\r`, so lines that come from there need one.
  let needsReturn = false;
  let at = 0;
  const same = (line: RawLine) => {
    const own = lines[at];
    if (!own) return false;
    if (own.raw === line.raw) return true;
    if (own.raw !== `${line.raw}\r`) return false;
    needsReturn = true;
    return true;
  };
  for (const [index, piece] of pieces.entries()) {
    const [start, count] =
      side === 'old' ? [piece.oldStart, piece.oldLines] : [piece.newStart, piece.newLines];
    // A piece without lines on this side names the line it comes after.
    const from = count === 0 ? start : start - 1;
    if (from < at || from > lines.length) return null;
    out.push(...lines.slice(at, from));
    at = from;
    for (let i = 0; i < piece.lines.length; ) {
      const line = piece.lines[i] as RawLine;
      if (line.kind === 'same') {
        if (!same(line)) return null;
        out.push(lines[at++] as RawLine);
        i++;
        continue;
      }
      // One stretch of removed lines and the ones that came in their place.
      const block: number[] = [];
      for (; i < piece.lines.length && (piece.lines[i] as RawLine).kind !== 'same'; i++) block.push(i);
      const own = block.filter((n) => (piece.lines[n] as RawLine).kind === leaving);
      const others = block.filter((n) => (piece.lines[n] as RawLine).kind !== leaving);
      const picked = others.map((n) => isPicked(index, n));
      let done = 0;
      const bring = (until: number) => {
        for (; done < Math.min(until, others.length); done++) {
          if (!picked[done]) continue;
          const { raw, bare } = piece.lines[others[done] as number] as RawLine;
          out.push({ raw, ...(bare ? { bare } : {}), ...FOREIGN });
        }
      };
      // Old lines that come back stand before the new ones, like they do in the difference.
      if (side === 'new' && !own.some((n) => isPicked(index, n))) bring(others.length);
      for (const [place, n] of own.entries()) {
        if (!same(piece.lines[n] as RawLine)) return null;
        if (isPicked(index, n)) bring(place + 1);
        else out.push(lines[at] as RawLine);
        at++;
      }
      bring(others.length);
    }
  }
  out.push(...lines.slice(at));
  const end = isWindows ? '\r\n' : '\n';
  return out
    .map((line, index) => {
      const foreign = (line as { foreign?: boolean }).foreign && needsReturn && !line.raw.endsWith('\r');
      if (line.bare) return index === out.length - 1 ? line.raw : line.raw + end;
      return `${line.raw}${foreign ? '\r' : ''}\n`;
    })
    .join('');
}
const FOREIGN = { foreign: true };
