/** What an agent is doing or did, in plain words. */
import { diffLines } from 'diff';
import type { AgentSession, ConnectedAgent, Focus, SessionStatus, ToolKind } from '../../../shared';
import { baseName, nameOfSymbol, PRODUCT } from '../../../shared';
import type { Tool } from './row-list';

const doing: Record<ToolKind, string> = {
  read: 'Reading',
  edit: 'Changing',
  delete: 'Removing',
  move: 'Moving',
  search: 'Searching',
  run: 'Running',
  think: 'Thinking',
  fetch: 'Reading',
  note: 'Writing a note',
  other: 'Working',
};
const done: Record<ToolKind, string> = {
  read: 'Read',
  edit: 'Changed',
  delete: 'Removed',
  move: 'Moved',
  search: 'Searched',
  run: 'Ran',
  think: 'Thought',
  fetch: 'Read',
  note: 'Left a note',
  other: '',
};
export const markFor = (kind: ToolKind): 'think' | 'write' | 'read' | 'run' | 'wire' =>
  kind === 'edit' || kind === 'delete' || kind === 'move' || kind === 'note'
    ? 'write'
    : kind === 'read' || kind === 'search' || kind === 'fetch'
      ? 'read'
      : kind === 'run'
        ? 'run'
        : 'think';

export const filesOf = (tool: Tool): string[] => [
  ...new Set([...tool.edits.map((e) => e.path), ...tool.places.map((p) => p.path)]),
];

export interface StepWords {
  verb: string;
  /** A file, a command or what was searched for. */
  what: string;
  code: boolean;
}
export function stepWords(tool: Tool): StepWords {
  const finished = tool.status === 'done' || tool.status === 'failed';
  const files = filesOf(tool);
  const first = files[0];
  const names = first ? `${baseName(first)}${files.length > 1 ? ` and ${files.length - 1} more` : ''}` : '';
  let verb = (finished ? done : doing)[tool.kind];
  const added = tool.kind === 'edit' && tool.edits.length > 0 && tool.edits.every((e) => e.before === null);
  if (added) verb = finished ? 'Added' : 'Adding';
  if (tool.status === 'failed') {
    verb = {
      read: "Couldn't read",
      edit: "Didn't change",
      delete: "Didn't remove",
      move: "Didn't move",
      search: 'Search stopped',
      run: 'Stopped or failed',
      think: 'Stopped',
      fetch: "Couldn't read",
      note: 'No note left',
      other: 'Not finished',
    }[tool.kind];
  }
  if (tool.kind === 'run') return { verb, what: plainCommand(tool.title), code: true };
  if (tool.kind === 'other' || tool.kind === 'think') return { verb, what: tool.title, code: false };
  if (tool.kind === 'note') return { verb: names ? `${verb} in` : verb, what: names, code: false };
  if (names && tool.kind !== 'search') return { verb, what: names, code: false };
  // Without a file, the program's own words are the best there is.
  return { verb: '', what: tool.title || verb, code: false };
}
const plainCommand = (title: string) =>
  title.replace(/^(run(ning)?|ran|execute)[:\s]+/i, '').replace(/^`+|`+$/g, '');

export function readWords(items: Tool[]): string {
  const files = new Set(items.filter((i) => i.kind === 'read').flatMap(filesOf)).size;
  const searches = items.filter((i) => i.kind === 'search').length;
  const read = files > 0 ? `Read ${files} ${files === 1 ? 'file' : 'files'}` : '';
  const searched = searches > 0 ? `searched ${searches === 1 ? 'once' : `${searches} times`}` : '';
  const both = [read, searched].filter(Boolean).join(', ');
  return both ? both[0]?.toUpperCase() + both.slice(1) : `Looked around, ${items.length} steps`;
}

/**
 * What a program printed, as someone would have read it: without the codes that color it in a
 * terminal, and with only the last state of a line that kept rewriting itself.
 */
export const plainOutput = (text: string): string =>
  text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: these are the codes
    .replace(/\u001b(?:\[[0-9;:?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g, '')
    .replace(/\r+(?=\n|$)/g, '')
    .split('\n')
    .map((line) => line.slice(line.lastIndexOf('\r') + 1))
    .join('\n')
    .trimEnd();

/** "42 s", "3 min 5 s", "1 h 12 min". */
export function lasted(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const counted = new WeakMap<Tool, { plus: number; minus: number }>();
export function lineCounts(tool: Tool): { plus: number; minus: number } {
  const known = counted.get(tool);
  if (known) return known;
  const sum = { plus: 0, minus: 0 };
  for (const edit of tool.edits) {
    for (const part of diffLines(edit.before ?? '', edit.after)) {
      if (part.added) sum.plus += part.count ?? 0;
      if (part.removed) sum.minus += part.count ?? 0;
    }
  }
  counted.set(tool, sum);
  return sum;
}

/** "Writing cupTimes in steep.ts", "Reading App.tsx", "Running npm test". */
export function focusWords(focus: Focus | undefined, status: SessionStatus): string {
  if (status === 'asking') return 'Waiting for your answer';
  if (status === 'starting') return 'Starting';
  if (!focus) return 'Thinking';
  const file = focus.path ? baseName(focus.path) : '';
  if (focus.doing === 'edit' && file) {
    return focus.symbolId?.includes('#')
      ? `Writing ${nameOfSymbol(focus.symbolId)} in ${file}`
      : `Writing ${file}`;
  }
  if ((focus.doing === 'read' || focus.doing === 'delete' || focus.doing === 'move') && file) {
    return `${doing[focus.doing]} ${file}`;
  }
  if (focus.doing === 'note' && file) {
    return `Leaving a note on ${focus.symbolId?.includes('#') ? nameOfSymbol(focus.symbolId) : file}`;
  }
  if (focus.doing === 'run') return `Running ${plainCommand(focus.title)}`;
  return focus.title || doing[focus.doing];
}

export const isBusy = (session: AgentSession): boolean =>
  session.status === 'working' || session.status === 'asking' || session.status === 'starting';

export function statusWords(session: AgentSession): string {
  switch (session.status) {
    case 'starting':
      return 'Starting';
    case 'working':
      return 'Working';
    case 'asking':
      return 'Needs your answer';
    case 'failed':
      return 'Ran into a problem';
    default:
      return '';
  }
}
export const agentName = (agent?: ConnectedAgent) => agent?.name ?? 'An agent you disconnected';
export const appName = PRODUCT.name;
export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
