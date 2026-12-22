/** What's different between a file in the last commit and the same file now. No React here. */
import { diffArrays } from 'diff';

export interface Hunk {
  /** The first line of it now, from 1. With `count` 0, lines were taken out right before this one. */
  line: number;
  count: number;
  /** What was there. */
  old: string[];
  /** Where that was in the last commit, from 1. */
  oldLine: number;
}
/** Files longer than this, or with more changes, are for the Git screen and not for a margin. */
const MOST_LINES = 20_000;
const MOST_EDITS = 3000;

/** Null when there's too much to say. */
export function hunksBetween(before: string, now: string): Hunk[] | null {
  if (before === now) return [];
  const [a, b] = [before.split('\n'), now.split('\n')];
  if (a.length > MOST_LINES || b.length > MOST_LINES) return null;
  const parts = diffArrays(a, b, { maxEditLength: MOST_EDITS });
  if (!parts) return null;
  const hunks: Hunk[] = [];
  let line = 1;
  let oldLine = 1;
  let open: Hunk | null = null;
  for (const { value, added, removed } of parts) {
    if (!added && !removed) {
      open = null;
      line += value.length;
      oldLine += value.length;
      continue;
    }
    if (!open) {
      open = { line, count: 0, old: [], oldLine };
      hunks.push(open);
    }
    if (added) {
      open.count += value.length;
      line += value.length;
    } else {
      open.old.push(...value);
      oldLine += value.length;
    }
  }
  return hunks;
}
export const kindOf = ({ count, old }: Pick<Hunk, 'count' | 'old'>): 'added' | 'changed' | 'removed' =>
  count === 0 ? 'removed' : old.length === 0 ? 'added' : 'changed';

/** The edit that puts one of them back, as positions in the text it was found in. */
export function putBack(now: string, hunk: Hunk): { from: number; to: number; insert: string } {
  const lines = now.split('\n');
  let from = 0;
  for (let i = 0; i < hunk.line - 1; i++) from += (lines[i]?.length ?? 0) + 1;
  const mine = lines.slice(hunk.line - 1, hunk.line - 1 + hunk.count);
  const length = mine.join('\n').length;
  const old = hunk.old.join('\n');
  const atEnd = hunk.line - 1 + hunk.count >= lines.length;
  if (hunk.count > 0 && hunk.old.length > 0) return { from, to: from + length, insert: old };
  // Whole lines come and go together with one line break: the one after them, or at the end the one before.
  if (hunk.count === 0) {
    return atEnd
      ? { from: now.length, to: now.length, insert: `\n${old}` }
      : { from, to: from, insert: `${old}\n` };
  }
  return atEnd
    ? { from: Math.max(0, from - 1), to: now.length, insert: '' }
    : { from, to: from + length + 1, insert: '' };
}
