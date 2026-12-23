/**
 * Finds the programs people installed. Windows gives an app the PATH it had when it was started, so a
 * program installed five minutes ago is missing from it. A Mac gives an app from the Dock almost no
 * PATH at all. This reads the PATH a new program would get (`login-shell.ts` for a Mac), adds the
 * folders installers use, and only ever returns absolute paths: starting something by its bare name
 * would let a file inside the open project run in its place.
 */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shellEnvironment } from '../login-shell';

type Env = Record<string, string | undefined>;

/** What finding needs to know about the computer. Tests pass in a pretend one. */
export interface Computer {
  platform: NodeJS.Platform;
  env: Env;
  home: string;
  /** The PATH values stored in the Windows registry, for the computer and for this person. */
  storedPaths(): Promise<string[]>;
  exists(file: string): Promise<boolean>;
  /** What's in a folder, or nothing when it isn't there. */
  list?(folder: string): Promise<string[]>;
  /** When a file last changed, as a number that only grows. */
  changed?(file: string): Promise<number>;
  /** Where a link leads. Windows makes links for the programs of Store apps. */
  follow?(file: string): Promise<string | null>;
  /** The names of the Linux systems inside Windows. Nothing is looked for in there. */
  linux?(): Promise<string[]>;
  /** Looks again at what may have changed since the app started. */
  refresh?(): Promise<void>;
}

/** Windows ignores case in names, a copied environment doesn't. */
export function readEnv(env: Env, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  const lower = name.toLowerCase();
  const key = Object.keys(env).find((k) => k.toLowerCase() === lower);
  return key ? env[key] : undefined;
}

const systemFile = (env: Env, name: string) =>
  path.win32.join(readEnv(env, 'SystemRoot') ?? 'C:\\Windows', 'System32', name);
export const cmdProgram = (env: Env = process.env) => systemFile(env, 'cmd.exe');
export const taskkillProgram = (env: Env = process.env) => systemFile(env, 'taskkill.exe');

const PATH_KEYS = [
  'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
  'HKCU\\Environment',
];
const LINUX_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss';
function askRegistry(key: string, what: string): Promise<string> {
  return new Promise((resolve) => {
    // Without the switch to UTF-8, a user name with an accent comes back garbled.
    execFile(
      cmdProgram(),
      ['/d', '/s', '/c', `"chcp 65001>nul & "${systemFile(process.env, 'reg.exe')}" query "${key}" ${what}"`],
      { windowsHide: true, windowsVerbatimArguments: true, timeout: 5000, encoding: 'utf8' },
      (_error, stdout) => resolve(stdout ?? ''),
    );
  });
}
/** `    Path    REG_EXPAND_SZ    C:\a;%USERPROFILE%\b` */
export function parseStoredPath(output: string): string {
  return /^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*?)\s*$/im.exec(output)?.[1] ?? '';
}

/** The Linux systems someone put there, without the ones Docker and the like keep for themselves. */
export const parseLinuxNames = (output: string): string[] =>
  [...output.matchAll(/^\s+DistributionName\s+REG_SZ\s+(.*?)\s*$/gim)]
    .map((match) => match[1] as string)
    .filter((name) => !/^(docker-desktop|rancher-desktop|podman-)/i.test(name));

let stored: { at: number; paths: Promise<string[]> } | null = null;

export const thisComputer: Computer = {
  platform: process.platform,
  env: process.env,
  home: os.homedir(),
  storedPaths: async () => {
    if (process.platform !== 'win32') {
      // On a Mac this fills in our own environment, the PATH with it, so there's nothing to add here.
      await shellEnvironment();
      return [];
    }
    // Starting an agent and looking for others often happen together. Once is enough for both.
    if (!stored || Date.now() - stored.at > 5000) {
      stored = {
        at: Date.now(),
        paths: Promise.all(PATH_KEYS.map(async (key) => parseStoredPath(await askRegistry(key, '/v Path')))),
      };
    }
    return stored.paths;
  },
  exists: async (file) => {
    try {
      // `lstat`, because Windows won't follow the links it makes for Store apps.
      const entry = await fs.lstat(file);
      if (entry.isDirectory()) return false;
      if (process.platform === 'win32') return true;
      if (!(await fs.stat(file)).isFile()) return false;
      await fs.access(file, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
  list: (folder) => fs.readdir(folder).catch(() => []),
  changed: async (file) => (await fs.stat(file)).mtimeMs,
  follow: (file) => fs.readlink(file).catch(() => null),
  linux: async () =>
    process.platform === 'win32'
      ? parseLinuxNames(await askRegistry(LINUX_KEY, '/s /v DistributionName'))
      : [],
  refresh: async () => {
    // An installer that ended a second ago may have changed the PATH since the last look.
    stored = null;
    await shellEnvironment({ again: true });
  },
};

/** The folders Windows gives every person for what programs keep. */
export function windowsFolders({ env, home }: Computer) {
  const { join } = path.win32;
  return {
    roaming: readEnv(env, 'APPDATA') ?? join(home, 'AppData', 'Roaming'),
    local: readEnv(env, 'LOCALAPPDATA') ?? join(home, 'AppData', 'Local'),
    programs: readEnv(env, 'ProgramFiles') ?? 'C:\\Program Files',
    shared: readEnv(env, 'ProgramData') ?? 'C:\\ProgramData',
  };
}

/** Where installers put programs, whether or not they managed to update the PATH. */
function usualFolders(computer: Computer): string[] {
  const { platform, env, home } = computer;
  if (platform !== 'win32') {
    const { join } = path.posix;
    const at = (...folders: string[]) => folders.map((folder) => join(home, folder));
    return [
      ...at('.local/bin', '.opencode/bin', '.grok/bin', '.claude/local', '.npm-global/bin', '.bun/bin'),
      // Programs that keep several versions of Node side by side.
      ...at('.volta/bin', '.asdf/shims', '.local/share/mise/shims', '.nodenv/shims'),
      ...(platform === 'darwin'
        ? at('Library/pnpm', 'Library/Application Support/fnm/aliases/default/bin')
        : at('.local/share/pnpm')),
      ...at('.local/share/fnm/aliases/default/bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      ...(platform === 'darwin' ? ['/opt/local/bin'] : []),
      '/usr/bin',
    ];
  }
  const { join } = path.win32;
  const { roaming, local, programs, shared } = windowsFolders(computer);
  const own = (name: string, ...rest: string[]) => {
    const folder = readEnv(env, name);
    return folder ? [join(folder, ...rest)] : [];
  };
  return [
    join(roaming, 'npm'),
    join(home, '.local', 'bin'),
    join(local, 'Microsoft', 'WinGet', 'Links'),
    join(programs, 'WinGet', 'Links'),
    ...own('SCOOP', 'shims'),
    join(home, 'scoop', 'shims'),
    join(shared, 'scoop', 'shims'),
    ...own('ChocolateyInstall', 'bin'),
    join(shared, 'chocolatey', 'bin'),
    ...own('PNPM_HOME'),
    ...own('PNPM_HOME', 'bin'),
    join(local, 'pnpm'),
    join(local, 'pnpm', 'bin'),
    ...own('BUN_INSTALL', 'bin'),
    join(home, '.bun', 'bin'),
    ...own('VOLTA_HOME', 'bin'),
    join(local, 'Volta', 'bin'),
    join(home, '.opencode', 'bin'),
    join(home, '.grok', 'bin'),
    join(home, '.claude', 'local'),
    join(home, '.npm-global'),
    join(local, 'Programs', 'OpenAI', 'Codex', 'bin'),
    ...own('NVM_SYMLINK'),
    join(programs, 'nodejs'),
    ...own('FNM_DIR', 'aliases', 'default'),
    join(roaming, 'fnm', 'aliases', 'default'),
    join(local, 'Microsoft', 'WindowsApps'),
  ];
}

/** `v24.10.1` comes before `v24.9.0`: by the numbers in a name, never by its letters. */
export function newestFirst(a: string, b: string): number {
  const numbers = (name: string) => (name.match(/\d+/g) ?? []).map(Number);
  const [x, y] = [numbers(a), numbers(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const difference = (y[i] ?? -1) - (x[i] ?? -1);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * Folders with a version in their name. nvm and fnm give each version of Node one, with the programs
 * npm installed for it, and only a shell knows which one is in use. Codex's own installer keeps its
 * versions side by side too. Newest first is the best guess when nothing else says.
 */
async function versionFolders(computer: Computer): Promise<string[]> {
  const { platform, env, home, list } = computer;
  if (!list) return [];
  const windows = platform === 'win32';
  const { join } = windows ? path.win32 : path.posix;
  const { roaming, local } = windowsFolders(computer);
  const roots: Array<{ at: string; inside: string[] }> = windows
    ? [
        { at: readEnv(env, 'NVM_HOME') ?? join(roaming, 'nvm'), inside: [] },
        { at: join(local, 'nvm'), inside: [] },
        {
          at: join(readEnv(env, 'FNM_DIR') ?? join(roaming, 'fnm'), 'node-versions'),
          inside: ['installation'],
        },
      ]
    : [{ at: join(env.NVM_DIR ?? join(home, '.nvm'), 'versions/node'), inside: ['bin'] }];
  roots.push({ at: join(home, '.codex', 'packages', 'standalone', 'releases'), inside: ['bin'] });
  const found = await Promise.all(
    roots.map(async ({ at, inside }) =>
      (await list(at))
        .filter((name) => /^v?\d+\.\d+\.\d+/.test(name))
        .sort(newestFirst)
        .map((name) => join(at, name, ...inside)),
    ),
  );
  return found.flat();
}

/**
 * Every folder worth looking in, in order, without repeats. Relative ones are dropped on purpose.
 * `strict` leaves out the usual folders, for what a terminal would find by name.
 */
export async function searchFolders(computer: Computer = thisComputer, strict = false): Promise<string[]> {
  const windows = computer.platform === 'win32';
  const kit = windows ? path.win32 : path.posix;
  const stored = await computer.storedPaths().catch(() => []);
  const usual = strict ? [] : [...usualFolders(computer), ...(await versionFolders(computer))];
  const expand = (text: string) =>
    windows
      ? text.replace(/%([^%]+)%/g, (whole, name: string) => readEnv(computer.env, name) ?? whole)
      : text;
  const lists = [readEnv(computer.env, 'PATH') ?? '', ...stored].flatMap((list) => list.split(kit.delimiter));
  const seen = new Set<string>();
  const folders: string[] = [];
  for (const raw of [...lists, ...usual]) {
    const folder = expand(raw.trim().replace(/^"(.*)"$/, '$1'));
    // On Windows `\tools` is "absolute" but depends on the current drive.
    if (!kit.isAbsolute(folder) || (windows && !/^([a-z]:|\\\\)/i.test(folder))) continue;
    const key = windows ? kit.normalize(folder).toLowerCase().replace(/\\$/, '') : folder;
    if (seen.has(key)) continue;
    seen.add(key);
    folders.push(folder);
  }
  return folders;
}

/** The PATH to give a program we start, so what it starts in turn is found too. */
export const joinFolders = (folders: string[], platform: NodeJS.Platform = process.platform) =>
  folders.join(platform === 'win32' ? ';' : ':');

/**
 * Every match in PATH order. On Windows a folder can hold `codex` (for Git Bash), `codex.cmd` and
 * `codex.ps1` side by side: only `.exe` and `.cmd` can be started directly.
 */
async function* matches(names: string[], computer: Computer, folders: string[]): AsyncGenerator<string> {
  const windows = computer.platform === 'win32';
  const kit = windows ? path.win32 : path.posix;
  const endings = windows ? ['.exe', '.cmd', '.bat'] : [''];
  for (const folder of folders) {
    for (const name of names) {
      const known = windows && /\.(exe|cmd|bat)$/i.test(name);
      for (const ending of known ? [''] : endings) {
        const file = kit.join(folder, name + ending);
        if (await computer.exists(file)) yield file;
      }
    }
  }
}
export async function findProgram(
  names: string[],
  computer: Computer = thisComputer,
  folders?: string[],
): Promise<string | null> {
  for await (const file of matches(names, computer, folders ?? (await searchFolders(computer)))) return file;
  return null;
}
/** All of them, for when the first one turns out not to start. */
export async function findPrograms(
  names: string[],
  computer: Computer,
  folders: string[],
): Promise<string[]> {
  const files: string[] = [];
  for await (const file of matches(names, computer, folders)) files.push(file);
  return files;
}
