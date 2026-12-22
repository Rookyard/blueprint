/** Which moments a filter lets through. Used by the service, and by the view for moments that just arrived. */
import type { HistoryFilter, Moment } from '../../shared';
import { isInside } from '../../shared';

export function matches(moment: Moment, filter?: HistoryFilter): boolean {
  if (!filter) return true;
  const { actor, path, symbolId, sessionId, text } = filter;
  if (filter.pinnedOnly && !moment.pinned) return false;
  if (sessionId && moment.sessionId !== sessionId) return false;
  if (path && !moment.files.some((f) => isInside(f.path, path) || (f.from && isInside(f.from, path)))) {
    return false;
  }
  if (symbolId && !moment.files.some((f) => f.symbols.some((s) => s.id === symbolId))) return false;
  if (text?.trim() && !matchesText(moment, text)) return false;
  if (actor === undefined) return true;
  if (actor === 'agents') return moment.actor.kind === 'agent';
  if (typeof actor === 'string') return moment.actor.kind === actor;
  return moment.actor.kind === 'agent' && moment.actor.agentId === actor.agentId;
}

function matchesText(moment: Moment, text: string): boolean {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = [
    moment.title,
    moment.label ?? '',
    moment.detail ?? '',
    moment.actor.kind === 'agent' ? moment.actor.name : '',
    ...moment.files.flatMap((f) => [f.path, f.from ?? '', ...f.symbols.map((s) => s.name)]),
  ]
    .join('\n')
    .toLowerCase();
  return words.every((word) => hay.includes(word));
}
