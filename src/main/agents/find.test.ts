import { describe, expect, test } from 'vitest';
import { type Computer, findProgram, parseStoredPath, searchFolders } from './find';

const windows = (files: string[], env: Record<string, string> = {}, stored: string[] = []): Computer => ({
  platform: 'win32',
  home: 'C:\\Users\\sam',
  env: { APPDATA: 'C:\\Users\\sam\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\sam', ...env },
  storedPaths: async () => stored,
  exists: async (file) => files.some((f) => f.toLowerCase() === file.toLowerCase()),
});

describe('finding programs on Windows', () => {
  test('a program installed after the app started is found through the stored PATH', async () => {
    const pc = windows(['D:\\Tools\\codex.exe'], { Path: 'C:\\Windows' }, ['', '%USERPROFILE%\\x;D:\\Tools']);
    expect(await findProgram(['codex'], pc)).toBe('D:\\Tools\\codex.exe');
  });
  test("npm's shell script and PowerShell file are passed over for the .cmd", async () => {
    const npm = 'C:\\Users\\sam\\AppData\\Roaming\\npm';
    const pc = windows([`${npm}\\claude`, `${npm}\\claude.ps1`, `${npm}\\claude.cmd`]);
    expect(await findProgram(['claude'], pc)).toBe(`${npm}\\claude.cmd`);
  });
  test('an .exe wins over a .cmd in the same folder, and an earlier folder wins over both', async () => {
    const files = ['C:\\a\\x.cmd', 'C:\\a\\x.exe', 'C:\\b\\x.exe'];
    expect(await findProgram(['x'], windows(files, { PATH: 'C:\\a;C:\\b' }))).toBe('C:\\a\\x.exe');
    expect(await findProgram(['x'], windows(files, { PATH: 'C:\\b;C:\\a' }))).toBe('C:\\b\\x.exe');
  });
  test('winget and scoop installs are found with nothing on the PATH', async () => {
    const local = 'C:\\Users\\sam\\AppData\\Local';
    const link = `${local}\\Microsoft\\WinGet\\Links\\copilot.exe`;
    const shim = 'C:\\Users\\sam\\scoop\\shims\\opencode.exe';
    const pc = windows([link, shim]);
    expect(await findProgram(['copilot'], pc)).toBe(link);
    expect(await findProgram(['opencode'], pc)).toBe(shim);
  });
  test('folders that depend on where we are never count, so a project can not plant a program', async () => {
    const pc = windows([], { PATH: '.;bin;\\tools;C:relative;"C:\\Quoted Folder";C:\\A;c:\\a\\' });
    const folders = await searchFolders(pc);
    expect(folders.slice(0, 2)).toEqual(['C:\\Quoted Folder', 'C:\\A']);
    expect(folders.every((f) => /^[a-z]:\\/i.test(f))).toBe(true);
  });
  test('a registry that can not be read is not the end of it', async () => {
    const pc = {
      ...windows(['C:\\a\\x.exe'], { PATH: 'C:\\a' }),
      storedPaths: () => Promise.reject(new Error('no')),
    };
    expect(await findProgram(['x'], pc)).toBe('C:\\a\\x.exe');
  });
  test('nothing found is null', async () => {
    expect(await findProgram(['nope'], windows([]))).toBeNull();
  });
});

describe('finding programs on a Mac', () => {
  const mac = (
    files: string[],
    env: Record<string, string> = {},
    folders: Record<string, string[]> = {},
  ) => ({
    platform: 'darwin' as const,
    home: '/Users/sam',
    // What an app gets when it's started from the Dock.
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ...env },
    storedPaths: async () => [],
    exists: async (file: string) => files.includes(file),
    list: async (folder: string) => folders[folder] ?? [],
  });

  test('every usual way of installing is found from the Dock', async () => {
    for (const file of [
      '/opt/homebrew/bin/codex',
      '/usr/local/bin/codex',
      '/opt/local/bin/codex',
      '/Users/sam/.local/bin/codex',
      '/Users/sam/.volta/bin/codex',
      '/Users/sam/.bun/bin/codex',
      '/Users/sam/.npm-global/bin/codex',
      '/Users/sam/Library/pnpm/codex',
      '/Users/sam/.asdf/shims/codex',
    ])
      expect(await findProgram(['codex'], mac([file]))).toBe(file);
  });
  test('the newest Node of nvm goes first, by number and not by letter', async () => {
    const at = '/Users/sam/.nvm/versions/node';
    const files = ['v9.11.2', 'v24.2.0', 'v24.10.1'].map((version) => `${at}/${version}/bin/claude`);
    const folders = { [at]: ['v9.11.2', 'v24.10.1', '.DS_Store', 'v24.2.0'] };
    expect(await findProgram(['claude'], mac(files, {}, folders))).toBe(`${at}/v24.10.1/bin/claude`);
  });
  test("what the person's shell says wins over any guess, and is asked for before looking", async () => {
    const env: Record<string, string> = {};
    const computer = mac(['/Users/sam/tools/claude', '/opt/homebrew/bin/claude'], env);
    computer.storedPaths = async () => {
      computer.env.PATH = '/Users/sam/tools:/opt/homebrew/bin:/usr/bin';
      return [];
    };
    expect(await findProgram(['claude'], computer)).toBe('/Users/sam/tools/claude');
  });
});

test('reads the PATH out of what reg.exe prints', () => {
  const output =
    '\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    C:\\Program Files\\A;%USERPROFILE%\\b\r\n\r\n';
  expect(parseStoredPath(output)).toBe('C:\\Program Files\\A;%USERPROFILE%\\b');
  expect(parseStoredPath('ERROR: The system was unable to find the specified registry key')).toBe('');
});
