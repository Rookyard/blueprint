/** A file both sides changed, taken apart at git's marks and put together again. No React here. */
export type ClashPart =
  | { kind: 'same'; lines: string[] }
  | { kind: 'clash'; index: number; ours: string[]; theirs: string[]; here: string; there: string };
export type Settled = 'ours' | 'theirs' | 'both' | { text: string };

const START = /^<{7}(?: (.*?))?\r?$/;
const BASE = /^\|{7}(?: .*)?\r?$/;
const MIDDLE = /^={7}\r?$/;
const END = /^>{7}(?: (.*?))?\r?$/;

/**
 * Null when the marks don't add up, for example because someone took out half of them. While commits are
 * being moved, git writes the person's own side last: `mineLast` turns that around.
 */
export function clashParts(text: string, mineLast = false): ClashPart[] | null {
  const parts: ClashPart[] = [];
  let same: string[] = [];
  let index = 0;
  type Open = { ours: string[]; theirs: string[]; here: string; side: 'ours' | 'base' | 'theirs' };
  let open: Open | null = null;
  for (const line of text.split('\n')) {
    const start = START.exec(line);
    if (!open) {
      if (start) {
        if (same.length > 0) parts.push({ kind: 'same', lines: same });
        same = [];
        open = { ours: [], theirs: [], here: start[1] ?? '', side: 'ours' };
      } else if (END.test(line)) return null;
      else same.push(line);
      continue;
    }
    const end = END.exec(line);
    if (start) return null;
    if (end) {
      if (open.side !== 'theirs') return null;
      const { ours, theirs, here } = open;
      const there = end[1] ?? '';
      const sides = mineLast
        ? { ours: theirs, theirs: ours, here: there, there: here }
        : { ours, theirs, here, there };
      parts.push({ kind: 'clash', index: index++, ...sides });
      open = null;
    } else if (open.side === 'ours' && BASE.test(line)) open.side = 'base';
    else if (open.side !== 'theirs' && MIDDLE.test(line)) open.side = 'theirs';
    // What was there before both changes. Neither side wants it back.
    else if (open.side !== 'base') open[open.side].push(line);
  }
  if (open) return null;
  if (same.length > 0) parts.push({ kind: 'same', lines: same });
  return parts;
}
export const clashesIn = (parts: ClashPart[]) =>
  parts.flatMap((part) => (part.kind === 'clash' ? [part] : []));

export function linesFor(part: Extract<ClashPart, { kind: 'clash' }>, how: Settled): string[] {
  if (how === 'ours') return part.ours;
  if (how === 'theirs') return part.theirs;
  if (how === 'both') return [...part.ours, ...part.theirs];
  if (how.text === '') return [];
  // Lines written here get the same line endings as the ones around them.
  const windows = [...part.ours, ...part.theirs].some((line) => line.endsWith('\r'));
  return how.text.split('\n').map((line) => (windows ? `${line}\r` : line));
}
/** The whole file with every choice in it. Null while one is missing. */
export function putTogether(parts: ClashPart[], settled: Readonly<Record<number, Settled>>): string | null {
  const lines: string[] = [];
  for (const part of parts) {
    if (part.kind === 'same') lines.push(...part.lines);
    else {
      const how = settled[part.index];
      if (how === undefined) return null;
      lines.push(...linesFor(part, how));
    }
  }
  return lines.join('\n');
}
