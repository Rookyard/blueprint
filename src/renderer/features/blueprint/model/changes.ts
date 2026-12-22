/** Which boxes changed, read from the timeline. */
import type { FileEdit, Moment, SymbolId } from '../../../../shared';
import type { Atlas } from './atlas';
import type { Since } from './scope';

export type Change = 'added' | 'changed';

export function changedBoxes(
  moments: readonly Moment[],
  since: Since,
  atlas: Atlas,
  now = new Date(),
  /** What's really different by now, when something was put back in between. */
  difference: readonly FileEdit[] | null = null,
): Map<SymbolId, Change> {
  const changed = new Map<SymbolId, Change>();
  const midnight = midnightOf(now);
  const anchor = since.kind === 'moment' ? moments.find((m) => m.id === since.momentId) : undefined;
  // Newest first: the oldest change to a box decides whether it's new.
  const counted = moments.filter((moment) => moment.kind !== 'start' && counts(moment));
  for (const { files } of difference ? [{ files: difference }] : counted) {
    for (const file of files) {
      for (const touched of file.symbols) {
        if (touched.change === 'removed') continue;
        changed.set(touched.id, touched.change);
      }
      // A file whose boxes weren't read counts as a whole.
      if (file.symbols.length === 0 && file.change !== 'removed') {
        for (const s of atlas.inFile(file.path))
          if (!s.parentId && !changed.has(s.id)) changed.set(s.id, 'changed');
      }
    }
  }
  for (const id of changed.keys()) if (!atlas.box(id)) changed.delete(id);
  return changed;

  function counts(moment: Moment): boolean {
    switch (since.kind) {
      case 'today':
        return new Date(moment.at) >= midnight;
      case 'moment':
        return anchor ? moment.seq > anchor.seq : moment.at > since.at;
      case 'agent':
        return moment.actor.kind === 'agent' && moment.actor.agentId === since.agentId;
      case 'you':
        return moment.actor.kind === 'you';
    }
  }
}

function midnightOf(now: Date): Date {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return midnight;
}

/**
 * The two points to compare when adding up every change would say too much: going back undoes some of
 * them, so boxes would show as changed that are just like they were. Null when adding up is right.
 */
export function pointsToCompare(
  moments: readonly Moment[],
  since: Since,
  now = new Date(),
): { earlier: string; later: string } | null {
  if (since.kind !== 'today' && since.kind !== 'moment') return null;
  const midnight = midnightOf(now);
  const at =
    since.kind === 'moment'
      ? moments.findIndex((m) => m.id === since.momentId)
      : moments.findIndex((m) => new Date(m.at) < midnight || m.kind === 'start');
  const [earlier, later] = [moments[at], moments[0]];
  if (!earlier || !later || !moments.slice(0, at).some((m) => m.kind === 'went-back')) return null;
  return { earlier: earlier.id, later: later.id };
}
