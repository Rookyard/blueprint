/** Which boxes changed, read from the timeline. */
import type { Moment, SymbolId } from '../../../../shared';
import type { Atlas } from './atlas';
import type { Since } from './scope';

export type Change = 'added' | 'changed';

export function changedBoxes(
  moments: readonly Moment[],
  since: Since,
  atlas: Atlas,
  now = new Date(),
): Map<SymbolId, Change> {
  const changed = new Map<SymbolId, Change>();
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const anchor = since.kind === 'moment' ? moments.find((m) => m.id === since.momentId) : undefined;
  // Newest first: the oldest change to a box decides whether it's new.
  for (const moment of moments) {
    if (moment.kind === 'start' || !counts(moment)) continue;
    for (const file of moment.files) {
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
