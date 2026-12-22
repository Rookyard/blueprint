/** How Claude Code's own tools read as steps: what kind, which file, what changed. */

import type { ToolKind } from '../../shared';
import type { ToolItem } from './conversation';
import { applyReplacement, type Conversation } from './conversation';

const KINDS: Record<string, ToolKind> = {
  Read: 'read',
  NotebookRead: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Bash: 'run',
  PowerShell: 'run',
  Monitor: 'run',
  Glob: 'search',
  Grep: 'search',
  LS: 'search',
  WebFetch: 'fetch',
  WebSearch: 'fetch',
  Agent: 'think',
  Task: 'think',
};
type Input = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const short = (value: string, most = 60) => {
  const line = value.trim().split('\n')[0] ?? '';
  return line.length > most ? `${line.slice(0, most - 3)}...` : line;
};
export const fileOf = (input: Input): string =>
  text(input.file_path) || text(input.notebook_path) || text(input.path);

/** The start of a search pattern that names a place of its own: `C:/Users/**` or `../other/*`. */
export function searchedIn(tool: string, input: Input): string {
  const pattern = tool === 'Glob' ? text(input.pattern) : '';
  const place = pattern.replace(/[^\\/]*[*?{[].*$/s, '');
  return /^([a-z]:|[\\/~])/i.test(place) || place.split(/[\\/]/).includes('..') ? `${place}*` : '';
}

/** Steps nobody needs to see: they show as the plan, or not at all. */
export const QUIET = new Set([
  'TodoWrite',
  'TaskCreate',
  'TaskUpdate',
  'TaskGet',
  'TaskList',
  'ToolSearch',
  'EnterPlanMode',
  // The plan itself is shown with the question about it.
  'ExitPlanMode',
]);

export function kindOf(tool: string, bridge?: string): ToolKind {
  if (bridge && tool.startsWith(`mcp__${bridge}__`)) return tool.endsWith('leave_note') ? 'note' : 'read';
  return KINDS[tool] ?? 'other';
}

export function titleOf(tool: string, input: Input, talk: Conversation, bridge?: string): string {
  const file = fileOf(input);
  const name = file ? talk.nameOf(file) : '';
  switch (tool) {
    case 'Read':
      return name ? `Read ${name}` : 'Read a file';
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return name ? `Edit ${name}` : 'Edit a file';
    case 'Write':
      return name ? `Write ${name}` : 'Write a file';
    case 'Bash':
    case 'PowerShell':
    case 'Monitor':
      return `Run ${short(text(input.command)) || 'a command'}`;
    case 'Glob':
    case 'Grep':
      return `Search for ${short(text(input.pattern), 40)}`;
    case 'WebFetch':
      return `Open ${short(text(input.url))}`;
    case 'WebSearch':
      return `Search the web for ${short(text(input.query), 40)}`;
    case 'Agent':
    case 'Task':
      return short(text(input.description)) || 'Hand part of this to a helper';
    case 'Skill':
      return `Use the skill ${short(text(input.skill) || text(input.command))}`;
    case 'ExitPlanMode':
      return 'The plan is ready';
  }
  if (bridge && tool === `mcp__${bridge}__leave_note`) return short(`Note: ${text(input.title)}`);
  if (bridge && tool === `mcp__${bridge}__whats_connected`) return 'Look at what is connected';
  if (bridge && tool === `mcp__${bridge}__read_notes`) return 'Read the notes';
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
  return mcp ? `Use ${mcp[2]?.replaceAll('_', ' ')} from ${mcp[1]}` : `Use ${tool}`;
}

/** The whole file before and after, worked out from what the tool is about to do. */
export async function editsOf(
  tool: string,
  input: Input,
  talk: Conversation,
  /** The file as it was when the program began to write about it. By now it may have changed it. */
  earlier?: Promise<string | null>,
): Promise<ToolItem['edits']> {
  const path = talk.path(fileOf(input));
  if (!path) return [];
  const before = await (earlier ?? talk.read(path));
  if (tool === 'Write') return [{ path, before, after: text(input.content) }];
  const changes =
    tool === 'MultiEdit' && Array.isArray(input.edits)
      ? (input.edits as Input[])
      : tool === 'Edit'
        ? [input]
        : [];
  let after: string | null = before ?? '';
  for (const change of changes) {
    after = applyReplacement(
      after,
      text(change.old_string),
      text(change.new_string),
      change.replace_all === true,
    );
    if (after === null) return [];
  }
  return changes.length > 0 ? [{ path, before, after }] : [];
}

/** The text of a tool's answer, whichever shape it came in. */
export function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (part?.type === 'text' ? text(part.text) : `(${part?.type ?? 'something'})`))
    .join('\n');
}
