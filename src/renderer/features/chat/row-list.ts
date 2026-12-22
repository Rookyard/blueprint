/** Turns a conversation's entries into the rows on screen. */
import type { ChatItem } from '../../../shared';
import { heldBack } from '../../state/agents';

export type You = Extract<ChatItem, { type: 'you' }>;
export type Said = Extract<ChatItem, { type: 'agent' }>;
export type Thought = Extract<ChatItem, { type: 'thought' }>;
export type Tool = Extract<ChatItem, { type: 'tool' }>;
export type Plan = Extract<ChatItem, { type: 'plan' }>;
export type Ask = Extract<ChatItem, { type: 'ask' }>;
export type End = Extract<ChatItem, { type: 'turn-end' }>;

export type Row =
  | { key: string; type: 'you'; item: You }
  /** The agent's name, once per turn, before the first thing it says or does. */
  | { key: string; type: 'who'; at: string }
  | { key: string; type: 'said'; item: Said }
  | { key: string; type: 'thought'; item: Thought }
  | { key: string; type: 'step'; item: Tool }
  /** Several files read or searches in a row, as one line. */
  | { key: string; type: 'steps'; items: Tool[] }
  | { key: string; type: 'plan'; item: Plan }
  | { key: string; type: 'ask'; item: Ask }
  | { key: string; type: 'end'; item: End; last: boolean };

const looking = (item: ChatItem): item is Tool =>
  item.type === 'tool' &&
  (item.kind === 'read' || item.kind === 'search') &&
  item.status === 'done' &&
  item.edits.length === 0;

/** A yes to one step. The step itself shows that it went ahead. */
const saidYes = (item: Ask) =>
  !item.dropped && item.options.find((o) => o.id === item.answer)?.meaning === 'allow';

/** A step of the current turn is still going on, so what the agent is doing is said there. */
export function saysItself(rows: Row[]): boolean {
  const turn = rows.slice(rows.findLastIndex((r) => r.type === 'you') + 1);
  return turn.some((r) => r.type === 'step' && (r.item.status === 'running' || r.item.status === 'waiting'));
}

export function toRows(items: ChatItem[]): Row[] {
  const rows: Row[] = [];
  const held = heldBack(items);
  const steps = new Set(items.flatMap((i) => (i.type === 'tool' ? [i.id] : [])));
  let named = false;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;
    if (item.type === 'you') {
      rows.push({ key: item.id, type: 'you', item });
      named = false;
      continue;
    }
    if (item.type === 'turn-end') {
      // A turn that ended well without changing anything needs no words.
      const quiet = item.reason === 'done' && !item.momentId;
      if (!quiet && !named) rows.push({ key: `${item.id}:who`, type: 'who', at: item.at });
      if (!quiet) rows.push({ key: item.id, type: 'end', item, last: i === items.length - 1 });
      continue;
    }
    if ((item.type === 'agent' || item.type === 'thought') && !item.text.trim()) continue;
    if (item.type === 'tool' && held.has(item.id)) continue;
    if (item.type === 'ask' && steps.has(item.toolId ?? '') && saidYes(item)) continue;
    if (!named) {
      rows.push({ key: `${item.id}:who`, type: 'who', at: item.at });
      named = true;
    }
    if (item.type === 'agent') rows.push({ key: item.id, type: 'said', item });
    else if (item.type === 'thought') rows.push({ key: item.id, type: 'thought', item });
    else if (item.type === 'plan') rows.push({ key: item.id, type: 'plan', item });
    else if (item.type === 'ask') rows.push({ key: item.id, type: 'ask', item });
    else {
      const run: Tool[] = [];
      for (let j = i; j < items.length; j++) {
        const next = items[j];
        if (!next || !looking(next)) break;
        run.push(next);
      }
      if (run.length >= 3) {
        rows.push({ key: `${item.id}:run`, type: 'steps', items: run });
        i += run.length - 1;
      } else rows.push({ key: item.id, type: 'step', item });
    }
  }
  return rows;
}

/** Two rows that would look the same. Lets finished rows skip drawing while an agent streams. */
export function sameRow(a: Row, b: Row): boolean {
  if (a === b) return true;
  if (a.type !== b.type || a.key !== b.key) return false;
  if (a.type === 'who' && b.type === 'who') return a.at === b.at;
  if (a.type === 'steps' && b.type === 'steps') {
    return a.items.length === b.items.length && a.items.every((item, i) => item === b.items[i]);
  }
  if (a.type === 'end' && b.type === 'end') return a.item === b.item && a.last === b.last;
  return 'item' in a && 'item' in b && a.item === b.item;
}

/** A message that would fill the panel by itself, like a pasted log. It shows its first ten lines. */
export const isLong = (text: string): boolean => text.length > 900 || text.split('\n').length > 16;

/** A first guess at a row's height. The real one is measured as soon as it shows. */
export function guessHeight(row: Row): number {
  switch (row.type) {
    case 'you':
      return isLong(row.item.input.text) ? 284 : 58 + Math.ceil(row.item.input.text.length / 46) * 20;
    case 'said':
      return 12 + Math.ceil(row.item.text.length / 46) * 20;
    case 'plan':
      return 30 + row.item.steps.length * 24;
    case 'ask':
      return row.item.answer ? 30 : 150;
    case 'end':
      return row.item.momentId ? 130 : 44;
    default:
      return 28;
  }
}
