/** Bringing two people's changes to one file together. Mine, theirs, and what both started from. */
import { presentableDiff } from '@codemirror/merge';
import { diff3Merge } from 'node-diff3';

/** Lines both sides changed in different ways. Only a person can choose. */
export interface Place {
  kind: 'place';
  mine: string[];
  theirs: string[];
  base: string[];
  /** First line of each version, counting from 0. */
  mineAt: number;
  theirsAt: number;
}
export type Piece = { kind: 'settled'; lines: string[] } | Place;
export interface Merge {
  pieces: Piece[];
  places: number;
  /** The finished text, or null while there are places to settle. */
  text: string | null;
}

export function mergeThree(mine: string, base: string, theirs: string): Merge {
  if (mine === theirs || theirs === base) return whole(mine);
  if (mine === base) return whole(theirs);
  const pieces = diff3Merge<string>(mine.split('\n'), base.split('\n'), theirs.split('\n')).map(
    (region): Piece =>
      region.ok
        ? { kind: 'settled', lines: region.ok }
        : {
            kind: 'place',
            mine: region.conflict.a,
            theirs: region.conflict.b,
            base: region.conflict.o,
            mineAt: region.conflict.aIndex,
            theirsAt: region.conflict.bIndex,
          },
  );
  const places = pieces.filter((p) => p.kind === 'place').length;
  return { pieces, places, text: places === 0 ? putTogether(pieces, []) : null };
}
const whole = (text: string): Merge => ({
  pieces: [{ kind: 'settled', lines: text.split('\n') }],
  places: 0,
  text,
});

export type Choice = 'mine' | 'theirs' | 'both';
/** One choice for each place, in order. A missing choice keeps mine, so nothing typed is ever dropped. */
export function putTogether(pieces: Piece[], choices: Array<Choice | undefined>): string {
  let place = 0;
  return pieces
    .flatMap((piece) => {
      if (piece.kind === 'settled') return piece.lines;
      const choice = choices[place++] ?? 'mine';
      if (choice === 'theirs') return piece.theirs;
      return choice === 'both' ? [...piece.mine, ...piece.theirs] : piece.mine;
    })
    .join('\n');
}

export interface Edit {
  from: number;
  to: number;
  insert: string;
}
/** The smallest edits that turn one text into the other, so cursors and scrolling stay where they were. */
export function editsBetween(before: string, after: string): Edit[] {
  if (before === after) return [];
  return presentableDiff(before, after, { scanLimit: 800, timeout: 120 }).map((change) => ({
    from: change.fromA,
    to: change.toA,
    insert: after.slice(change.fromB, change.toB),
  }));
}
