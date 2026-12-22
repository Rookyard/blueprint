/**
 * Finds the programs people installed. Windows gives an app the PATH it had when it was started, so a
 * program installed five minutes ago is missing from it. This reads the PATH a new program would get,
 * adds the folders installers use, and only ever returns absolute paths: starting something by its
 * bare name would let a file inside the open project run in its place.
 */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type Env = Record<string, string | undefined>;

/** What finding needs to know about the computer. Tests pass in a pretend one. */
export interface Computer {
  platform: NodeJS.Platform;
  env: Env;
  home: string;
  /** The PATH values stored in the Windows registry, for the computer and for this person. */
  storedPaths(): Promise<string[]>;
  exists(file: string): Promise<boolean>;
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
function readStoredPath(key: string): Promise<string> {
  return new Promise((resolve) => {
    // Without the switch to UTF-8, a user name with an accent comes back garbled.
    execFile(
      cmdProgram(),
      ['/d', '/s', '/c', `"chcp 65001>nul & "${systemFile(process.env, 'reg.exe')}" query "${key}" /v Path"`],
      { windowsHide: true, windowsVerbatimArguments: true, timeout: 5000, encoding: 'utf8' },
      (_error, stdout) => resolve(parseStoredPath(stdout ?? '')),
    );
  });
}
/** `    Path    REG_EXPAND_SZ    C:\a;%USERPROFILE%\b` */
export function parseStoredPath(output: string): string {
  return /^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*?)\s*$/im.exec(output)?.[1] ?? '';
}

let stored: { at: number; paths: Promise<string[]> } | null = null;

export const thisComputer: Computer = {
  platform: process.platform,
  env: process.env,
  home: os.homedir(),
  storedPaths: async () => {
    if (process.platform !== 'win32') return [];
    // Starting an agent and looking for others often happen together. Once is enough for both.
    if (!stored || Date.now() - stored.at > 5000) {
      stored = { at: Date.now(), paths: Promise.all(PATH_KEYS.map(readStoredPath)) };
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
};

/** Where installers put programs, whether or not they managed to update the PATH. */
function usualFolders({ platform, env, home }: Computer): string[] {
  if (platform !== 'win32') {
    return [
      path.posix.join(home, '.local/bin'),
      path.posix.join(home, '.opencode/bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
    ];
  }
  const { join } = path.win32;
  const roaming = readEnv(env, 'APPDATA') ?? join(home, 'AppData', 'Roaming');
  const local = readEnv(env, 'LOCALAPPDATA') ?? join(home, 'AppData', 'Local');
  const programs = readEnv(env, 'ProgramFiles') ?? 'C:\\Program Files';
  return [
    join(roaming, 'npm'),
    join(home, '.local', 'bin'),
    join(local, 'Microsoft', 'WinGet', 'Links'),
    join(programs, 'WinGet', 'Links'),
    join(home, 'scoop', 'shims'),
    join(readEnv(env, 'ProgramData') ?? 'C:\\ProgramData', 'scoop', 'shims'),
    join(local, 'pnpm'),
    join(home, '.bun', 'bin'),
    join(local, 'Volta', 'bin'),
    join(home, '.opencode', 'bin'),
    join(local, 'Programs', 'OpenAI', 'Codex', 'bin'),
    join(programs, 'nodejs'),
    join(local, 'Microsoft', 'WindowsApps'),
  ];
}

/**
 * Every folder worth looking in, in order, without repeats. Relative ones are dropped on purpose.
 * `strict` leaves out the usual folders, for what a terminal would find by name.
 */
export async function searchFolders(computer: Computer = thisComputer, strict = false): Promise<string[]> {
  const windows = computer.platform === 'win32';
  const kit = windows ? path.win32 : path.posix;
  const stored = await computer.storedPaths().catch(() => []);
  const expand = (text: string) =>
    windows
      ? text.replace(/%([^%]+)%/g, (whole, name: string) => readEnv(computer.env, name) ?? whole)
      : text;
  const lists = [readEnv(computer.env, 'PATH') ?? '', ...stored].flatMap((list) => list.split(kit.delimiter));
  const seen = new Set<string>();
  const folders: string[] = [];
  for (const raw of [...lists, ...(strict ? [] : usualFolders(computer))]) {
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
 * The first match in PATH order. On Windows a folder can hold `codex` (for Git Bash), `codex.cmd`
 * and `codex.ps1` side by side: only `.exe` and `.cmd` can be started directly.
 */
export async function findProgram(
  names: string[],
  computer: Computer = thisComputer,
  folders?: string[],
): Promise<string | null> {
  const windows = computer.platform === 'win32';
  const kit = windows ? path.win32 : path.posix;
  const endings = windows ? ['.exe', '.cmd', '.bat'] : [''];
  for (const folder of folders ?? (await searchFolders(computer))) {
    for (const name of names) {
      const known = windows && /\.(exe|cmd|bat)$/i.test(name);
      for (const ending of known ? [''] : endings) {
        const file = kit.join(folder, name + ending);
        if (await computer.exists(file)) return file;
      }
    }
  }
  return null;
}
