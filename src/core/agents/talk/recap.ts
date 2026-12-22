import type { ChatItem } from '../../../shared';

const LIMIT = 14_000;

/**
 * What was said before, for an agent whose program was started again and doesn't remember.
 * The newest part is kept when it's long. Empty when there was nothing before.
 */
export function recap(items: ChatItem[]): string {
  const lines: string[] = [];
  for (const item of items) {
    if (item.type === 'you') lines.push(`Person: ${item.input.text}`);
    else if (item.type === 'agent') lines.push(`You: ${item.text}`);
    else if (item.type === 'tool' && item.status === 'done') {
      const files = [...new Set([...item.edits, ...item.places].map((e) => e.path))].join(', ');
      if (item.edits.length > 0) lines.push(`You changed: ${files}`);
      else if (item.kind === 'run') lines.push(`You ran: ${item.title}`);
    }
  }
  if (lines.length === 0) return '';
  const kept: string[] = [];
  let size = 0;
  for (const line of lines.toReversed()) {
    const short = line.length > 2500 ? `${line.slice(0, 2500)} [...]` : line;
    if (size + short.length > LIMIT) {
      kept.unshift('[Earlier messages left out]');
      break;
    }
    size += short.length;
    kept.unshift(short);
  }
  return `This conversation started earlier and is being picked up again. What was said so far:\n\n${kept.join('\n')}\n\n[End of the earlier conversation. The new message:]`;
}
