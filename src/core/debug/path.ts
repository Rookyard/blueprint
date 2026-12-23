import type { SymbolId } from '../../shared';

/** More than this can't be told apart in the blueprint. */
const MOST = 40;

/**
 * The functions a program went through last, oldest first. `stack` is where it stands now, with the
 * function that's running at the end. After a step it's one function further, or back in the one before.
 * After a longer run nobody knows what happened in between, so only the way that led here is told.
 */
export function nextPath(before: SymbolId[], stack: SymbolId[], why: 'step' | 'other'): SymbolId[] {
  const way = stack.filter((id, i) => id !== stack[i - 1]);
  const now = way.at(-1);
  if (now === undefined) return why === 'step' ? before : [];
  if (why === 'other' || before.length === 0) return way.slice(-MOST);
  if (before.at(-1) === now) return before;
  // Into something that was called from where it was: everything in between belongs to the way too.
  const from = way.lastIndexOf(before.at(-1) as SymbolId);
  return [...before, ...(from === -1 ? [now] : way.slice(from + 1))].slice(-MOST);
}
