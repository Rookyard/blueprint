/** Decides whether something an agent wants to do needs a yes from the person first. */
import { baseName, type ChatItem, type Settings, type ToolKind, toProjectPath } from '../../../shared';
import { isGuarded, looksPrivate } from '../../files/guarded';
import type { AskInput } from '../../ports';

type Tool = Extract<ChatItem, { type: 'tool' }>;

export interface Verdict {
  /** A real question to the person, not a permission. Always shown. */
  question: boolean;
  /** Would reach something outside the project's folder. */
  outside: boolean;
  /** Reads something that looks like keys or passwords. An agent sends what it reads to its provider. */
  secret: boolean;
  risky: boolean;
  /** Two asks with the same key are the same exact kind of thing. */
  key: string;
  /** What a standing yes would cover, in words. */
  covers: string;
}

const isWindows = (root: string) => /^([a-zA-Z]:|\\\\)/.test(root);
const RISKY: ToolKind[] = ['run', 'delete', 'fetch', 'other'];

const isAbsolute = (path: string) => /^([a-zA-Z]:[\\/]|[\\/])/.test(path);
/** `D:` and `D:notes.txt` mean a place on another drive that only Windows knows. */
const isOnDrive = (path: string) => /^[a-zA-Z]:(?![\\/])/.test(path);
const slashes = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');

/** Does this path lead out of the project? `root` is null in the preview, where nothing is outside. */
export function leaves(path: string, root: string | null): boolean {
  if (/^(~|\$HOME\b|\$env:|%[A-Za-z_]+%)/i.test(path)) return true;
  if (isOnDrive(path) && (!root || isWindows(root))) return true;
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
  const windows = isWindows(root);
  // Git Bash writes C:\work as /c/work.
  const fold = (p: string) =>
    windows
      ? slashes(p)
          .toLowerCase()
          .replace(/^\/([a-z])(?=\/|$)/, '$1:')
      : slashes(p);
  const parts: string[] = [];
  for (const part of fold(path).split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  const full = parts.join('/');
  const home = fold(root);
  return full !== home && !full.startsWith(`${home}/`);
}

/** Places that a shell fills in: the home folder and whatever a variable holds. */
const FILLED_IN = /\$\{?env:|\$\{?(HOME|USERPROFILE|HOMEPATH|APPDATA|LOCALAPPDATA|TEMP|TMP)\b/i;
/** `%APPDATA%`, and not the `%h%n` that git's own formats are made of. */
const FILLED_IN_CMD = /%[A-Za-z_][\w()]{2,}%/;

/** Careful on purpose: a command that only might leave the project counts as leaving it. */
export function commandLeaves(command: string, root: string | null): boolean {
  const windows = root !== null && isWindows(root);
  // cmd.exe drops a lone ^, so `.^.` is `..` to it.
  const plain = windows ? command.replace(/\^(.)/gs, '$1') : command;
  if (FILLED_IN.test(plain) || (windows && FILLED_IN_CMD.test(plain))) return true;
  const words = plain.match(/"[^"]*"|'[^']*'|[^\s;&|<>()]+/g) ?? [];
  return words.some((raw) => {
    const word = raw.replace(/^["']|["']$/g, '');
    const value = word.replace(/^(?:-[\w-]+[=:]|\/[\w-]+:|[\w-]+=)["']?(?=[~./\\]|[a-zA-Z]:)/, '');
    if (/^[a-z][a-z0-9+.-]+:\/\//i.test(value)) return /^file:/i.test(value);
    // `/c`, `/q`: switches for Windows programs, not folders.
    if (/^\/[a-zA-Z?]{1,2}$/.test(value)) return false;
    if (/^~/.test(value)) return true;
    if (/^\/dev\/(null|stdin|stdout|stderr)$/.test(value)) return false;
    if (windows && isOnDrive(value)) return value.toLowerCase() !== root.slice(0, 2).toLowerCase();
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
  const secrets = kind === 'read' ? [...new Set(paths.filter(looksPrivate))].sort() : [];
  const guarded = looks ? [] : [...new Set(paths.filter(isGuarded))].sort();
  if (command !== null) {
    // The same words do something else in another folder.
    const where = paths.length > 0 ? ` in ${[...new Set(paths)].sort().join(' ')}` : '';
    key = `run ${command}${where}`;
    covers = `Run ${command}${where}`;
  } else if (away.length > 0) {
    const all = [...new Set(away.map((p) => (kind === 'delete' ? slashes(p) : folderAbove(p))))].sort();
    key = `${kind} outside ${all.join(' ')}`;
    covers = `${kind === 'delete' ? 'Delete' : looks ? 'Read files in' : 'Change files in'} ${all.join(' and ')}`;
  } else if (secrets.length > 0) {
    key = `read exactly ${secrets.join(' ')}`;
    covers = `Read ${secrets.join(' and ')}`;
  } else if (guarded.length > 0 && (kind === 'edit' || kind === 'delete' || kind === 'move')) {
    key = `${kind} exactly ${guarded.join(' ')}`;
    covers = `${{ edit: 'Change', delete: 'Delete', move: 'Move' }[kind]} ${guarded.join(' and ')}`;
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
    const exact = input.about?.exact;
    key = `${kind} ${input.title}${exact === undefined ? '' : `\n${exact}`}`;
    covers = exact === undefined ? input.title : `${input.title}, exactly like this time`;
  }
  const secret = secrets.length > 0;
  const risky = input.risk === 'high' || outside || secret || guarded.length > 0 || RISKY.includes(kind);
  return { question, outside, secret, risky, key, covers };
}

export function mustAsk(verdict: Verdict, mode: Settings['agents']['ask'], alreadyAllowed: boolean): boolean {
  if (verdict.question) return true;
  if (alreadyAllowed) return false;
  if (verdict.outside || verdict.secret) return true;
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

/** Characters that can't be seen, or that turn the letters after them around. */
const UNSEEN = /(?![\t\n])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0]/gu;
const SHOWN = 40_000;
/**
 * What someone says yes to has to be what they see. Characters that hide something show up as their
 * number, and a text too long to read says so at the top.
 */
export function plainToSee(text: string): string {
  const seen = text
    .replace(/\r\n/g, '\n')
    .replace(UNSEEN, (c) => `[U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}]`);
  if (seen.length <= SHOWN) return seen;
  const half = SHOWN / 2;
  return `[${(seen.length - SHOWN).toLocaleString('en')} characters from the middle aren't shown]\n${seen.slice(0, half)}\n[...]\n${seen.slice(-half)}`;
}
