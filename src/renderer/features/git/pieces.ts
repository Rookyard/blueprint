/** Which lines of a change belong to which function, and which of them are picked. No React here. */
import type { GitPiece } from '../../../shared';
import type { Part } from './actions';
import type { Touch } from './readings';

type Line = GitPiece['lines'][number];
const within = (n: number | undefined, lines: [number, number] | undefined) =>
  n !== undefined && lines !== undefined && n >= lines[0] && n <= lines[1];

export const isIn = (touch: Touch, line: Line): boolean =>
  line.kind === 'removed' ? within(line.old, touch.was) : within(line.new, touch.now);

/** The changed lines of one function, piece by piece. */
export function partsOf(touch: Touch, pieces: GitPiece[]): Part[] {
  return pieces.flatMap((piece): Part[] => {
    const lines = piece.lines.flatMap((line, i) => (line.kind !== 'same' && isIn(touch, line) ? [i] : []));
    if (lines.length === 0) return [];
    const changed = piece.lines.filter((line) => line.kind !== 'same').length;
    return [lines.length === changed ? { piece: piece.id } : { piece: piece.id, lines }];
  });
}
/** The function a piece is about: the one with most of its changed lines, and of those the smallest. */
export function touchOf(piece: GitPiece, touches: Touch[]): Touch | undefined {
  let best: { touch: Touch; count: number; size: number } | undefined;
  for (const touch of touches) {
    const count = piece.lines.filter((line) => line.kind !== 'same' && isIn(touch, line)).length;
    if (count === 0) continue;
    const [from, to] = touch.now ?? touch.was ?? [0, 0];
    const size = to - from;
    if (!best || count > best.count || (count === best.count && size < best.size)) {
      best = { touch, count, size };
    }
  }
  return best?.touch;
}
/** Where in the file it is, in words: "line 12", "lines 12 to 18". */
export function sayLines(piece: GitPiece): string {
  const numbers = piece.lines.flatMap((line) => (line.kind === 'same' ? [] : [line.new ?? line.old ?? 0]));
  const [first, last] = [Math.min(...numbers), Math.max(...numbers)];
  if (!Number.isFinite(first)) return '';
  return first === last ? `line ${first}` : `lines ${first} to ${last}`;
}

/** Picked lines, as `piece line`. */
export const lineKey = (piece: string, line: number) => `${piece} ${line}`;
export function pickedIn(piece: GitPiece, picked: ReadonlySet<string>): number[] {
  return piece.lines.flatMap((line, i) =>
    line.kind !== 'same' && picked.has(lineKey(piece.id, i)) ? [i] : [],
  );
}
