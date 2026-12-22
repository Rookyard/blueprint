import { describe, expect, it } from 'vitest';
import { cleanEnvironment, freshPath, languageOnMac } from './environment';
import { type Computer, findShells, registryValues } from './shells';

function windows(options: {
  files: string[];
  env?: Record<string, string>;
  registry?: Record<string, string>;
}): Computer {
  const files = new Set(options.files.map((f) => f.toLowerCase()));
  return {
    platform: 'win32',
    env: {
      SystemRoot: 'C:\\Windows',
      ProgramFiles: 'C:\\Program Files',
      'ProgramFiles(x86)': 'C:\\Program Files (x86)',
      LOCALAPPDATA: 'C:\\Users\\Sam\\AppData\\Local',
      USERPROFILE: 'C:\\Users\\Sam',
      Path: 'C:\\Windows\\System32;C:\\Windows',
      ...options.env,
    },
    exists: async (file) => files.has(file.toLowerCase()),
    registry: async (key = '') => options.registry?.[key] ?? '',
  };
}
const basics = [
  'C:\\Windows\\System32\\cmd.exe',
  'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  'C:\\Windows\\System32\\bash.exe',
  'C:\\Windows\\System32\\wsl.exe',
];

describe('finding shells on Windows', () => {
  it('offers what every Windows has, and nothing it only pretends to have', async () => {
    const shells = await findShells(windows({ files: basics }));
    // bash.exe and wsl.exe are there without any Linux installed.
    expect(shells.map((s) => s.id)).toEqual(['powershell', 'cmd']);
  });

  it('puts PowerShell 7 first, wherever it came from', async () => {
    for (const file of [
      'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
      'C:\\Users\\Sam\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe',
      'C:\\Users\\Sam\\scoop\\shims\\pwsh.exe',
    ]) {
      const [first] = await findShells(windows({ files: [...basics, file] }));
      expect(first).toMatchObject({ id: 'pwsh', path: file });
    }
  });

  it('finds Git Bash through Git itself, never the System32 one', async () => {
    const fromRegistry = await findShells(
      windows({
        files: [...basics, 'D:\\Tools\\Git\\bin\\bash.exe'],
        registry: {
          'HKLM\\SOFTWARE\\GitForWindows':
            '\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\GitForWindows\r\n    InstallPath    REG_SZ    D:\\Tools\\Git\r\n\r\n',
        },
      }),
    );
    expect(fromRegistry.find((s) => s.id === 'git-bash')?.path).toBe('D:\\Tools\\Git\\bin\\bash.exe');

    const fromPath = await findShells(
      windows({
        files: [...basics, 'E:\\Portable\\Git\\bin\\bash.exe'],
        env: { Path: 'C:\\Windows\\System32;"E:\\Portable\\Git\\cmd"' },
      }),
    );
    expect(fromPath.find((s) => s.id === 'git-bash')?.path).toBe('E:\\Portable\\Git\\bin\\bash.exe');
  });

  it('lists each installed Linux by name and leaves Docker out', async () => {
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss';
    const shells = await findShells(
      windows({
        files: basics,
        registry: {
          [key]: [
            'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss\\{1}',
            '    DistributionName    REG_SZ    Ubuntu-24.04',
            '',
            'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss\\{2}',
            '    DistributionName    REG_SZ    docker-desktop',
            '',
          ].join('\r\n'),
        },
      }),
    );
    expect(shells.filter((s) => s.id.startsWith('wsl'))).toEqual([
      {
        id: 'wsl:Ubuntu-24.04',
        name: 'Ubuntu-24.04 (WSL)',
        path: 'C:\\Windows\\System32\\wsl.exe',
        args: ['-d', 'Ubuntu-24.04'],
      },
    ]);
  });
});

describe('finding shells on a Mac', () => {
  const mac = (files: string[], SHELL?: string): Computer => ({
    platform: 'darwin',
    env: { SHELL },
    exists: async (file) => files.includes(file),
    registry: async () => '',
  });
  const every = ['/bin/zsh', '/bin/bash', '/bin/sh'];

  it("starts with the person's own, as a login shell, so it reads their files", async () => {
    const [first, ...others] = await findShells(mac([...every, '/opt/homebrew/bin/fish'], '/bin/zsh'));
    expect(first).toEqual({ id: 'zsh', name: 'zsh', path: '/bin/zsh', args: ['-l'] });
    expect(others.map((s) => s.path)).toEqual(['/bin/bash', '/opt/homebrew/bin/fish']);
  });
  it('takes the newer bash someone installed over the old one of the same name', async () => {
    const shells = await findShells(mac([...every, '/opt/homebrew/bin/bash'], '/opt/homebrew/bin/bash'));
    expect(shells.map((s) => s.path)).toEqual(['/opt/homebrew/bin/bash', '/bin/zsh']);
  });
  it('gives programs a language, because an app from the Dock has none', async () => {
    const has = async (file: string) => file === '/usr/share/locale/nl_NL.UTF-8/LC_COLLATE';
    expect(await languageOnMac({}, has, 'nl-NL')).toEqual({ LANG: 'nl_NL.UTF-8' });
    expect(await languageOnMac({}, has, 'en-NL')).toEqual({ LANG: 'en_US.UTF-8' });
    expect(await languageOnMac({}, has, 'nl')).toEqual({ LANG: 'en_US.UTF-8' });
    expect(await languageOnMac({ LANG: 'C' }, has, 'nl-NL')).toEqual({});
  });
});

describe('the environment', () => {
  it("leaves Blueprint's and Electron's own settings out", () => {
    const env = cleanEnvironment(
      {
        HOME: '/home/sam',
        ELECTRON_RUN_AS_NODE: '1',
        NODE_OPTIONS: '--inspect',
        BLUEPRINT_DATA: '/tmp/x',
        NODE_ENV: 'production',
        '=C:': 'C:\\',
      },
      '1.2.3',
      { CODEX_HOME: 'C:\\second' },
    );
    expect(env).toMatchObject({ HOME: '/home/sam', TERM: 'xterm-256color', CODEX_HOME: 'C:\\second' });
    for (const name of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'BLUEPRINT_DATA', 'NODE_ENV', '=C:']) {
      expect(env).not.toHaveProperty(name);
    }
  });

  it('adds folders that were put on the PATH after Blueprint started', async () => {
    const path = await freshPath(
      windows({
        files: [],
        registry: {
          'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment':
            '    Path    REG_EXPAND_SZ    %SystemRoot%\\system32;C:\\Program Files\\nodejs\\\r\n',
          'HKCU\\Environment': '    Path    REG_EXPAND_SZ    %USERPROFILE%\\AppData\\Roaming\\npm\r\n',
        },
      }),
    );
    expect(path).toBe(
      'C:\\Windows\\System32;C:\\Windows;C:\\Program Files\\nodejs\\;C:\\Users\\Sam\\AppData\\Roaming\\npm',
    );
  });

  it('reads registry values with spaces in them', () => {
    expect(registryValues('    Install Path    REG_SZ    C:\\My Tools\\Git  \r\n')).toEqual({
      'Install Path': 'C:\\My Tools\\Git',
    });
  });
});
