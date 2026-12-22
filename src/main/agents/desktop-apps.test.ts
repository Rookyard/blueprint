import { describe, expect, test } from 'vitest';
import { desktopApp, isWindowedApp } from './desktop-apps';
import type { Computer } from './find';

/** A pretend computer with only these files on it. A number is when it was last changed. */
function pretend(
  platform: 'win32' | 'darwin',
  given: Record<string, number>,
  links: Record<string, string> = {},
) {
  const windows = platform === 'win32';
  const slash = windows ? '\\' : '/';
  const same = (text: string) => (windows ? text.toLowerCase() : text);
  const files = Object.keys(given);
  const computer: Computer = {
    platform,
    home: windows ? 'C:\\Users\\sam' : '/Users/sam',
    env: windows
      ? { APPDATA: 'C:\\Users\\sam\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\sam\\AppData\\Local' }
      : {},
    storedPaths: async () => [],
    exists: async (file) => files.some((f) => same(f) === same(file)),
    changed: async (file) => given[file] ?? 0,
    follow: async (file) => links[file] ?? null,
    list: async (folder) => {
      const start = same(folder.endsWith(slash) ? folder : folder + slash);
      const inside = files.filter((f) => same(f).startsWith(start));
      return [...new Set(inside.map((f) => f.slice(start.length).split(slash)[0] as string))];
    },
  };
  return computer;
}
const pc = (files: Record<string, number>, links?: Record<string, string>) => pretend('win32', files, links);
const mac = (files: string[]) => pretend('darwin', Object.fromEntries(files.map((f) => [f, 1])));

const ROAMING = 'C:\\Users\\sam\\AppData\\Roaming';
const LOCAL = 'C:\\Users\\sam\\AppData\\Local';
const STORE = `${LOCAL}\\Packages\\Claude_pzs8sxrjxfjjc`;
const CODEX_STORE = `${LOCAL}\\Packages\\OpenAI.Codex_2p2nqsd0c76g0`;
const BIN = `${LOCAL}\\OpenAI\\Codex\\bin`;

describe('the Claude app on Windows', () => {
  test('its newest Claude Code goes first, by number, from the plain and the Store kind', async () => {
    const inStore = `${STORE}\\LocalCache\\Roaming\\Claude\\claude-code`;
    const app = await desktopApp(
      'claude-code',
      pc({
        [`${LOCAL}\\AnthropicClaude\\claude.exe`]: 1,
        [`${ROAMING}\\Claude\\claude-code\\2.1.99\\claude.exe`]: 9,
        [`${ROAMING}\\Claude\\claude-code\\notes.txt`]: 9,
        [`${inStore}\\2.1.355\\claude.exe`]: 1,
        [`${inStore}\\2.1.360\\half-a-download.tmp`]: 9,
      }),
    );
    expect(app).toMatchObject({ name: 'Claude', here: true });
    expect(app?.programs).toEqual([
      `${inStore}\\2.1.355\\claude.exe`,
      `${ROAMING}\\Claude\\claude-code\\2.1.99\\claude.exe`,
    ]);
  });
  test('the app is seen when its Code tab was never opened', async () => {
    expect(await desktopApp('claude-code', pc({ [`${STORE}\\Settings\\settings.dat`]: 1 }))).toMatchObject({
      name: 'Claude',
      here: true,
      programs: [],
      why: 'no-program',
    });
    // What an app that was taken off left behind isn't the app.
    const left = pc({ [`${ROAMING}\\Claude\\config.json`]: 1, [`${LOCAL}\\AnthropicClaude\\.dead`]: 1 });
    expect(await desktopApp('claude-code', left)).toMatchObject({ here: false, programs: [] });
  });
});

describe('the ChatGPT app on Windows', () => {
  test('the copy it made for itself is used, the latest one, and never one still being made', async () => {
    const app = await desktopApp(
      'codex',
      pc({
        [`${CODEX_STORE}\\Settings\\settings.dat`]: 1,
        [`${BIN}\\b94c2a\\codex.exe`]: 5,
        [`${BIN}\\11f0de\\codex.exe`]: 8,
        [`${BIN}\\.staging-77\\codex.exe`]: 9,
        'C:\\Users\\sam\\.codex\\plugins\\.plugin-appserver\\codex.exe': 9,
      }),
    );
    expect(app?.programs).toEqual([
      `${BIN}\\11f0de\\codex.exe`,
      `${BIN}\\b94c2a\\codex.exe`,
      'C:\\Users\\sam\\.codex\\plugins\\.plugin-appserver\\codex.exe',
    ]);
  });
  test('without a copy, the one inside the app is out of reach', async () => {
    const app = await desktopApp('codex', pc({ [`${CODEX_STORE}\\Settings\\settings.dat`]: 1 }));
    expect(app).toMatchObject({ name: 'ChatGPT', here: true, programs: [], why: 'locked' });
  });
  test('an older ChatGPT app has no Codex at all', async () => {
    const older = pc({ [`${LOCAL}\\Packages\\OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0\\x.dat`]: 1 });
    expect(await desktopApp('codex', older)).toMatchObject({ here: true, why: 'no-program' });
  });
});

describe('on a Mac', () => {
  const code = '/Users/sam/Library/Application Support/Claude/claude-code';
  test('Claude Code is found inside its small app or beside it, newest first', async () => {
    const app = await desktopApp(
      'claude-code',
      mac([
        '/Applications/Claude.app/Contents/Info.plist',
        `${code}/2.1.9/claude`,
        `${code}/2.1.10/claude.app/Contents/MacOS/claude`,
      ]),
    );
    expect(app?.here).toBe(true);
    expect(app?.programs).toEqual([
      `${code}/2.1.10/claude.app/Contents/MacOS/claude`,
      `${code}/2.1.9/claude`,
    ]);
  });
  test('Codex is found in ChatGPT, for one person or for everyone, and not in ChatGPT Classic', async () => {
    const own = '/Users/sam/Applications/ChatGPT.app/Contents/Resources/codex';
    expect((await desktopApp('codex', mac([own])))?.programs).toEqual([own]);
    const classic = mac(['/Applications/ChatGPT Classic.app/Contents/Info.plist']);
    expect(await desktopApp('codex', classic)).toMatchObject({ here: true, programs: [], why: 'no-program' });
  });
});

test('neither app says nothing about the others, or on Linux', async () => {
  expect(await desktopApp('goose', pc({}))).toBeNull();
  expect(await desktopApp('codex', { ...pc({}), platform: 'linux' })).toBeNull();
  expect(await desktopApp('claude-code', pc({}))).toMatchObject({ here: false, programs: [] });
});

test('an app with a window is told from the program with the same name, without starting it', async () => {
  const alias = `${LOCAL}\\Microsoft\\WindowsApps\\Claude.exe`;
  const codexAlias = `${LOCAL}\\Microsoft\\WindowsApps\\codex.exe`;
  const computer = pc(
    { [`${LOCAL}\\Programs\\OpenCode\\resources\\app.asar`]: 1 },
    { [codexAlias]: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1_x64__2p\\app\\resources\\codex.exe' },
  );
  for (const app of [
    alias,
    `${LOCAL}\\AnthropicClaude\\claude.exe`,
    `${LOCAL}\\AnthropicClaude\\app-1.2.3\\claude.exe`,
    `${LOCAL}\\Programs\\OpenCode\\OpenCode.exe`,
  ])
    expect(await isWindowedApp(app, computer), app).toBe(true);
  for (const program of [
    codexAlias,
    'C:\\Users\\sam\\.local\\bin\\claude.exe',
    `${ROAMING}\\Claude\\claude-code\\2.1.355\\claude.exe`,
  ])
    expect(await isWindowedApp(program, computer), program).toBe(false);
  const onMac = mac(['/Applications/Claude.app/Contents/Resources/app.asar']);
  expect(await isWindowedApp('/Applications/Claude.app/Contents/MacOS/Claude', onMac)).toBe(true);
  expect(await isWindowedApp('/Applications/ChatGPT.app/Contents/Resources/codex', onMac)).toBe(false);
});
