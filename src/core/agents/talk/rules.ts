/** Decides whether something an agent wants to do needs a yes from the person first. */
import { baseName, type ChatItem, type Settings, type ToolKind, toProjectPath } from '../../../shared';
import type { AskInput } from '../../ports';

type Tool = Extract<ChatItem, { type: 'tool' }>;

export interface Verdict {
  /** A real question to the person, not a permission. Always shown. */
  question: boolean;
  /** Would reach something outside the project's folder. */
  outside: boolean;
  risky: boolean;
  /** Two asks with the same key are the same exact kind of thing. */
  key: string;
  /** What a standing yes would cover, in words. */
  covers: string;
}

const RISKY: ToolKind[] = ['run', 'delete', 'fetch', 'other'];

const isAbsolute = (path: string) => /^([a-zA-Z]:[\\/]|[\\/])/.test(path);
const slashes = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');

/** Does this path lead out of the project? `root` is null in the preview, where nothing is outside. */
export function leaves(path: string, root: string | null): boolean {
  if (/^(~|\$HOME\b|\$env:|%[A-Za-z_]+%)/i.test(path)) return true;
  if (!isAbsolute(path)) {
    try {
      toProjectPath(path);
      return false;
    } catch {
      return true;
    }
  }
  if (!root) return true;
  // Windows doesn't care about letter case, so neither does this.
  const windows = /^[a-zA-Z]:/.test(root);
  const fold = (p: string) => (windows ? slashes(p).toLowerCase() : slashes(p));
  const parts: string[] = [];
  for (const part of fold(path).split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  const full = parts.join('/');
  const home = fold(root);
  return full !== home && !full.startsWith(`${home}/`);
}

/** Careful on purpose: a command that only might leave the project counts as leaving it. */
export function commandLeaves(command: string, root: string | null): boolean {
  const words = command.match(/"[^"]*"|'[^']*'|[^\s;&|<>()]+/g) ?? [];
  return words.some((raw) => {
    const word = raw.replace(/^["']|["']$/g, '');
    const value = word.replace(/^--?[\w-]+=/, '');
    if (/^[a-z][a-z0-9+.-]+:\/\//i.test(value)) return /^file:/i.test(value);
    // `/c`, `/q`: switches for Windows programs, not folders.
    if (/^\/[a-zA-Z?]{1,2}$/.test(value)) return false;
    if (/^(~|\$HOME\b|\$\{HOME\}|\$env:|%[A-Za-z_]+%)/i.test(value)) return true;
    if (isAbsolute(value)) return leaves(value, root);
    return value.split(/[\\/]/).includes('..') && leaves(value, root);
  });
}

const hostOf = (address: string) => {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
};
const folderAbove = (path: string) => slashes(path).replace(/\/[^/]*$/, '') || slashes(path);

/** Commands that change installed packages. A copy of the project shares those with the real one. */
const PACKAGES =
  /\b(npm|pnpm|yarn|bun)(\.cmd)?\s+(-\S+\s+)*(i|install|ci|add|rm|remove|un|uninstall|up|update|upgrade|dedupe|prune|link|unlink|rebuild)\b|\byarn\s*($|[&|;])/i;
const inPackages = (path: string) => path.split(/[\\/]/).includes('node_modules');

export function judge(
  input: AskInput,
  tool: Tool | undefined,
  root: string | null,
  ownCopy = false,
): Verdict {
  const kind: ToolKind = input.about?.kind ?? tool?.kind ?? 'other';
  const yeses = input.options.filter((o) => o.meaning === 'allow').length;
  const question = (!input.about && !tool) || yeses > 1;
  const command =
    kind === 'run' ? (input.about?.command ?? input.detail ?? tool?.title ?? input.title).trim() : null;
  const paths =
    input.about?.paths ?? (tool ? [...tool.places.map((p) => p.path), ...tool.edits.map((e) => e.path)] : []);
  const looks = kind === 'read' || kind === 'search';
  const away = paths.filter((path) => leaves(path, root) || (ownCopy && !looks && inPackages(path)));
  const outside =
    away.length > 0 ||
    (command !== null && (commandLeaves(command, root) || (ownCopy && PACKAGES.test(command))));

  let key: string;
  let covers: string;
  if (command !== null) {
    key = `run ${command}`;
    covers = `Run ${command}`;
  } else if (away.length > 0) {
    const all = [...new Set(away.map((p) => (kind === 'delete' ? slashes(p) : folderAbove(p))))].sort();
    key = `${kind} outside ${all.join(' ')}`;
    covers = `${kind === 'delete' ? 'Delete' : looks ? 'Read files in' : 'Change files in'} ${all.join(' and ')}`;
  } else if (
    kind === 'edit' ||
    kind === 'delete' ||
    kind === 'move' ||
    kind === 'read' ||
    kind === 'search'
  ) {
    key = kind;
    covers = {
      edit: 'Change files in this project',
      delete: 'Delete files in this project',
      move: 'Move files in this project',
      read: 'Read files in this project',
      search: 'Search this project',
    }[kind];
  } else if (kind === 'fetch' && input.about?.address) {
    const host = hostOf(input.about.address);
    key = `fetch ${host}`;
    covers = `Read pages from ${host}`;
  } else {
    key = `${kind} ${input.title}`;
    covers = input.title;
  }
  return { question, outside, risky: input.risk === 'high' || outside || RISKY.includes(kind), key, covers };
}

export function mustAsk(verdict: Verdict, mode: Settings['agents']['ask'], alreadyAllowed: boolean): boolean {
  if (verdict.question) return true;
  if (alreadyAllowed) return false;
  if (verdict.outside) return true;
  if (mode === 'everything') return true;
  return mode === 'risky' && verdict.risky;
}

/** A short title from the first thing the person wrote. */
export function titleFrom(text: string, files: string[] = []): string {
  const line = text
    .split('\n')
    .map((l) => l.replace(/^[#>*\-\s]+/, '').trim())
    .find(Boolean);
  if (!line) return files[0] ? `About ${baseName(files[0])}` : 'New conversation';
  if (line.length <= 64) return line;
  const cut = line.slice(0, 64);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).trimEnd()}…`;
}
