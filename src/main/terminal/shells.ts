/** Finds the shells a person really has. Knows the traps of Windows, and is tested without one. */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { givenEnvironment, loginShell } from '../login-shell';

export interface Shell {
  id: string;
  name: string;
  path: string;
  args: string[];
}

/** What the search needs from the computer, so tests can pretend to be any computer. */
export interface Computer {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  /** True for a file or a Store shortcut, which is a link that can't be opened like a file. */
  exists(file: string): Promise<boolean>;
  /** The text `reg.exe query ...` prints, or '' when the key isn't there. */
  registry(...query: string[]): Promise<string>;
}

export const thisComputer: Computer = {
  platform: process.platform,
  // On a Mac our own environment gets what the person's shell sets up. A shell in a terminal reads
  // those files itself, and starting from the result would put its folders in another order.
  env: process.platform === 'darwin' ? { ...givenEnvironment, SHELL: loginShell() } : process.env,
  exists: (file) =>
    fs.lstat(file).then(
      (s) => !s.isDirectory(),
      () => false,
    ),
  registry: (...query) =>
    new Promise((resolve) => {
      const reg = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\reg.exe');
      execFile(
        reg,
        ['query', ...query],
        { windowsHide: true, timeout: 4000, maxBuffer: 4 * 1024 * 1024 },
        (error, text) => resolve(error ? '' : text),
      );
    }),
};

export async function findShells(computer: Computer = thisComputer): Promise<Shell[]> {
  return computer.platform === 'win32' ? findOnWindows(computer) : findOnUnix(computer);
}

/** `Path` on Windows has no fixed capitals, and `process.env` copies lose that magic. */
export function readEnv(env: Record<string, string | undefined>, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  const found = Object.keys(env).find((key) => key.toLowerCase() === name.toLowerCase());
  return found === undefined ? undefined : env[found];
}

async function findOnWindows(computer: Computer): Promise<Shell[]> {
  const get = (name: string) => readEnv(computer.env, name);
  const system = path.win32.join(get('SystemRoot') ?? 'C:\\Windows', 'System32');
  const programs = [get('ProgramW6432'), get('ProgramFiles'), get('ProgramFiles(x86)')];
  const local = get('LOCALAPPDATA');
  const home = get('USERPROFILE');
  const onPath = (get('Path') ?? '')
    .split(';')
    .map((folder) => folder.trim().replace(/^"|"$/g, ''))
    .filter((folder) => path.win32.isAbsolute(folder));
  const inside = (folder: string | undefined, ...rest: string[]) =>
    folder ? path.win32.join(folder, ...rest) : null;
  const first = async (candidates: Array<string | null>) => {
    for (const file of candidates) if (file && (await computer.exists(file))) return file;
    return null;
  };

  const [pwsh, powershell, cmd, bash, linux] = await Promise.all([
    first([
      ...programs.map((p) => inside(p, 'PowerShell\\7\\pwsh.exe')),
      ...onPath.map((p) => inside(p, 'pwsh.exe')),
      inside(local, 'Microsoft\\WindowsApps\\pwsh.exe'),
      inside(home, 'scoop\\shims\\pwsh.exe'),
      inside(home, '.dotnet\\tools\\pwsh.exe'),
      ...programs.map((p) => inside(p, 'PowerShell\\7-preview\\pwsh.exe')),
    ]),
    first([inside(system, 'WindowsPowerShell\\v1.0\\powershell.exe')]),
    first([inside(system, 'cmd.exe'), get('ComSpec') ?? null]),
    findGitBash(computer, programs, local, home, onPath, first, inside),
    findLinux(computer, system),
  ]);
  const shells: Shell[] = [];
  if (pwsh) shells.push({ id: 'pwsh', name: 'PowerShell', path: pwsh, args: ['-NoLogo'] });
  if (powershell) {
    shells.push({ id: 'powershell', name: 'Windows PowerShell', path: powershell, args: ['-NoLogo'] });
  }
  if (cmd) shells.push({ id: 'cmd', name: 'Command Prompt', path: cmd, args: [] });
  if (bash) shells.push({ id: 'git-bash', name: 'Git Bash', path: bash, args: ['--login', '-i'] });
  return [...shells, ...linux];
}

/**
 * `bash.exe` in System32 is the door to WSL, not Git Bash, so a plain search of the PATH finds the
 * wrong one. Go from Git's own folder instead.
 */
async function findGitBash(
  computer: Computer,
  programs: Array<string | undefined>,
  local: string | undefined,
  home: string | undefined,
  onPath: string[],
  first: (candidates: Array<string | null>) => Promise<string | null>,
  inside: (folder: string | undefined, ...rest: string[]) => string | null,
) {
  const roots: Array<string | undefined> = [];
  for (const hive of ['HKCU', 'HKLM']) {
    const text = await computer.registry(`${hive}\\SOFTWARE\\GitForWindows`, '/v', 'InstallPath');
    roots.push(registryValues(text).InstallPath);
  }
  roots.push(
    ...programs.map((p) => inside(p, 'Git') ?? undefined),
    inside(local, 'Programs\\Git') ?? undefined,
    inside(home, 'scoop\\apps\\git\\current') ?? undefined,
  );
  for (const folder of onPath) {
    // `C:\tools\Git\cmd` or `...\Git\bin` or `...\Git\mingw64\bin`
    const match = /^(.*\\git)\\(?:cmd|bin|mingw64\\bin)\\?$/i.exec(folder);
    if (match) roots.push(match[1]);
  }
  return first(roots.map((root) => inside(root, 'bin\\bash.exe')));
}

/** Every Linux the person installed. `wsl.exe` alone proves nothing: Windows ships it empty. */
async function findLinux(computer: Computer, system: string): Promise<Shell[]> {
  const wsl = path.win32.join(system, 'wsl.exe');
  if (!(await computer.exists(wsl))) return [];
  const text = await computer.registry(
    'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss',
    '/s',
    '/v',
    'DistributionName',
  );
  return [...text.matchAll(/^\s+DistributionName\s+REG_SZ\s+(.+?)\s*$/gm)]
    .map((m) => m[1] as string)
    .filter((name) => !/^(docker|rancher|podman)-/i.test(name))
    .map((name) => ({ id: `wsl:${name}`, name: `${name} (WSL)`, path: wsl, args: ['-d', name] }));
}

async function findOnUnix(computer: Computer): Promise<Shell[]> {
  const wanted = [
    computer.env.SHELL,
    '/bin/zsh',
    '/bin/bash',
    ...['/opt/homebrew/bin/fish', '/usr/local/bin/fish', '/usr/bin/fish'],
    '/bin/sh',
  ];
  const shells: Shell[] = [];
  for (const file of wanted) {
    if (!file || !path.posix.isAbsolute(file)) continue;
    const id = path.posix.basename(file);
    if (shells.some((s) => s.id === id) || !(await computer.exists(file))) continue;
    if (id === 'sh' && shells.length > 0) continue;
    shells.push({ id, name: id, path: file, args: id === 'sh' ? [] : ['-l'] });
  }
  return shells;
}

/** Reads `    Name    REG_SZ    value` lines. */
export function registryValues(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s{2,}(.+?)\s+REG_(?:EXPAND_)?SZ\s+(.*?)\s*$/.exec(line);
    if (match?.[1]) values[match[1]] = match[2] ?? '';
  }
  return values;
}
