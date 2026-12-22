/** What an agent is doing, in plain words. */
import type { ToolKind } from '../../../shared';
import { baseName } from '../../../shared';

export interface Saying {
  /** "Writing" */
  verb: string;
  /** "cupTimes" */
  what: string;
  /** "steep.ts", when it isn't already in `what`. */
  where?: string;
}
interface About {
  doing: ToolKind;
  title: string;
  path?: string;
  /** The function, when there is one. */
  name?: string | null;
  isNew?: boolean;
}

const now: Record<ToolKind, string> = {
  read: 'Reading',
  edit: 'Changing',
  delete: 'Removing',
  move: 'Moving',
  search: 'Searching for',
  run: 'Running',
  think: 'Thinking it through',
  fetch: 'Looking up',
  note: 'Leaving a note on',
  other: 'Working on',
};
const past: Record<ToolKind, string> = {
  read: 'Read',
  edit: 'Changed',
  delete: 'Removed',
  move: 'Moved',
  search: 'Searched for',
  run: 'Ran',
  think: 'Thought it through',
  fetch: 'Looked up',
  note: 'Left a note on',
  other: 'Worked on',
};
/** Verbs agents already put in their titles, so "Run npm test" doesn't become "Running Run npm test". */
const spoken: Partial<Record<ToolKind, RegExp>> = {
  read: /^(read|reading|open|opening|view|viewing)\s+(file\s+)?/i,
  edit: /^(edit|editing|write|writing|update|updating|change|changing|create|creating)\s+(file\s+)?/i,
  delete: /^(delete|deleting|remove|removing)\s+(file\s+)?/i,
  move: /^(move|moving|rename|renaming)\s+/i,
  search: /^(search|searching|grep|find|finding|look|looking)\s+(for\s+)?/i,
  run: /^(run|running|execute|executing|bash|shell)[:\s]+/i,
  fetch: /^(fetch|fetching|get|look up|looking up|open|opening)\s+/i,
  note: /^(leave|leaving|write|writing|add|adding)\s+(a\s+)?note\s+(on|about)?\s*/i,
};
const tidy = (doing: ToolKind, title: string) =>
  title
    .replace(/`/g, '')
    .replace(spoken[doing] ?? /^$/, '')
    .split('\n')[0]
    ?.trim() ?? '';

function say(verbs: Record<ToolKind, string>, writing: string, about: About): Saying {
  const { doing, title, path, name, isNew } = about;
  const verb = doing === 'edit' && isNew ? writing : verbs[doing];
  if (doing === 'think') return { verb, what: '' };
  const file = path ? baseName(path) : undefined;
  if (doing === 'edit' || doing === 'read' || doing === 'delete' || doing === 'move' || doing === 'note') {
    if (name && name !== file) return { verb, what: name, where: file };
    if (file) return { verb, what: file };
  }
  return { verb, what: tidy(doing, title) || file || 'something' };
}
export const sayNow = (about: About): Saying => say(now, 'Writing', about);
export const sayDone = (about: About): Saying => say(past, 'Wrote', about);
export const sentence = ({ verb, what, where }: Saying): string =>
  [verb, what, where && `in ${where}`].filter(Boolean).join(' ');

export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** "App.tsx, steep.ts and 3 more" */
export function listNames(names: string[], most = 2): string {
  const all = [...new Set(names)];
  if (all.length <= Math.max(2, most)) {
    return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
  }
  return `${all.slice(0, most).join(', ')} and ${all.length - most} more`;
}
