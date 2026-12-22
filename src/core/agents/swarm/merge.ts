/** Bringing two versions of a text back together, line by line. */
import { diff3Merge } from 'node-diff3';

export type Merged = { ok: true; text: string } | { ok: false; marked: string };

const lines = (text: string) => text.replace(/\r\n/g, '\n').split('\n');

/**
 * Three-way merge. `mine` and `theirs` both started from `base`. When they changed the same lines
 * in different ways the answer isn't ok, and `marked` shows both versions one after the other.
 */
export function merge3(
  base: string,
  mine: string,
  theirs: string,
  names: { mine: string; theirs: string } = { mine: 'mine', theirs: 'theirs' },
): Merged {
  if (mine === theirs || theirs === base) return { ok: true, text: mine };
  if (mine === base) return { ok: true, text: theirs };
  const eol = theirs.includes('\r\n') ? '\r\n' : '\n';
  const regions = diff3Merge(lines(mine), lines(base), lines(theirs), { excludeFalseConflicts: true });
  const out: string[] = [];
  let clean = true;
  for (const region of regions) {
    if (region.ok) out.push(...region.ok);
    else if (region.conflict) {
      clean = false;
      out.push(
        `<<<<<<< ${names.mine}`,
        ...region.conflict.a,
        '=======',
        ...region.conflict.b,
        `>>>>>>> ${names.theirs}`,
      );
    }
  }
  const text = out.join(eol);
  return clean ? { ok: true, text } : { ok: false, marked: text };
}
