/** Putting one change in or taking it out while keeping everything else. Line by line, never guessing. */
import { diff3Merge } from 'node-diff3';

export type LineEnds = 'lf' | 'crlf' | 'mixed';
export function lineEnds(text: string): LineEnds {
  const all = text.split('\n').length - 1;
  const windows = text.split('\r\n').length - 1;
  if (windows === 0) return 'lf';
  return windows === all ? 'crlf' : 'mixed';
}
export const withLineEnds = (text: string, ends: LineEnds): string => {
  if (ends === 'mixed') return text;
  const plain = text.replace(/\r\n/g, '\n');
  return ends === 'crlf' ? plain.replace(/\n/g, '\r\n') : plain;
};

/**
 * `now` with the change from `after` back to `before` applied. Null when somebody has since changed
 * the same lines, because then there's no answer a program should pick.
 */
export function takeOut(now: string, after: string, before: string): string | null {
  if (now === after) return before;
  if (after === before) return now;
  const ends = lineEnds(now);
  // A file that only switched between Windows and Unix line endings shouldn't look all different.
  const even = [now, after, before].every((text) => lineEnds(text) !== 'mixed');
  const [mine, base, theirs] = [now, after, before].map((text) =>
    (even ? withLineEnds(text, 'lf') : text).split('\n'),
  ) as [string[], string[], string[]];
  const result: string[] = [];
  for (const region of diff3Merge(mine, base, theirs, { excludeFalseConflicts: true })) {
    if (region.conflict) return null;
    if (region.ok) result.push(...region.ok);
  }
  const text = result.join('\n');
  return even ? withLineEnds(text, ends) : text;
}
