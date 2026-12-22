import type { ChatItem } from '../../../shared';

type Ask = Extract<ChatItem, { type: 'ask' }>;

/** Something harmful can hide below what's in sight, so a long question says that it is one. */
const isLong = (detail = '') => detail.split('\n').length > 7 || detail.length > 500;

/** What someone should know before they answer, wherever the question is shown. */
export function beforeAnswering(ask: Ask, name: string): { warnings: string[]; always?: string } {
  const warnings: string[] = [];
  if (ask.always !== undefined && isLong(ask.detail))
    warnings.push("There's more than fits here. Scroll down to read it all.");
  if (ask.outside) warnings.push("This reaches outside the project's folder.");
  if (ask.always === undefined || !ask.options.some((o) => o.meaning === 'always')) return { warnings };
  const covers = ask.always.replace(/^./, (c) => c.toLowerCase());
  return { warnings, always: `Always means: ${covers}, for ${name}, in this project only.` };
}
