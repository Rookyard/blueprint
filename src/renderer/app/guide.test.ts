// @vitest-environment happy-dom
/**
 * The last part of docs/GUIDE.md lists every shortcut, on Windows and on a Mac. It's written from the code,
 * so it can't be wrong. After changing a shortcut:
 *   npm test -- src/renderer/app/guide -u
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

const GUIDE = path.resolve('docs/GUIDE.md');
const START = '<!-- shortcuts: written by src/renderer/app/guide.test.ts -->';
const END = '<!-- end of shortcuts -->';

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';

interface Shortcut {
  id: string;
  title: string;
  group: string;
  keys: string;
}
/** The app started from nothing, the way it is on that system. */
async function shortcutsOn(userAgent: string): Promise<Shortcut[]> {
  vi.resetModules();
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  vi.stubEnv('BLUEPRINT_SYSTEM', userAgent === MAC ? 'mac' : 'windows');
  await import('./features');
  const { registerFrameCommands } = await import('../workspace/commands');
  const { keysOf } = await import('../workspace/keys');
  const { allCommands } = await import('../workspace/registry');
  registerFrameCommands();
  return allCommands().flatMap((command) => {
    const keys = keysOf(command, {});
    return keys ? [{ id: command.id, title: command.title, group: command.group, keys }] : [];
  });
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const NAMES: Record<string, string> = { PageUp: 'Page Up', PageDown: 'Page Down' };
const onWindows = (keys: string) =>
  keys
    .split('+')
    .map((key) => NAMES[key] ?? key)
    .join('+');

/** Apple's order and signs. Inside the app, `Ctrl` is written where a Mac has Command. */
const HELD = { Control: '⌃', Alt: '⌥', Shift: '⇧', Ctrl: '⌘' };
const SIGNS: Record<string, string> = {
  Left: '←',
  Right: '→',
  Up: '↑',
  Down: '↓',
  Enter: '↩',
  Tab: '⇥',
  Backspace: '⌫',
  Delete: '⌦',
};
function onMac(keys: string): string {
  const parts = keys.split('+');
  const key = parts.pop() ?? '';
  const held = Object.entries(HELD).flatMap(([name, sign]) => (parts.includes(name) ? [sign] : []));
  return held.join('') + (SIGNS[key] ?? NAMES[key] ?? key);
}

/** A ` inside code needs two around it. */
const code = (keys: string) => (keys.includes('`') ? `\`\` ${keys} \`\`` : `\`${keys}\``);

it('the guide lists every shortcut, for both systems', { timeout: 60_000 }, async () => {
  const windows = await shortcutsOn(WINDOWS);
  const mac = new Map((await shortcutsOn(MAC)).map((s) => [s.id, s.keys]));
  const groups = [...new Set(windows.map((s) => s.group))].sort();
  const tables = groups.map((group) => {
    const rows = windows
      .filter((s) => s.group === group)
      .sort((a, b) => a.title.localeCompare(b.title, 'en'))
      .map((s) => `| ${s.title} | ${code(onWindows(s.keys))} | ${code(onMac(mac.get(s.id) ?? s.keys))} |`);
    return [`### ${group}`, '', '| | Windows | Mac |', '| --- | --- | --- |', ...rows].join('\n');
  });

  const text = readFileSync(GUIDE, 'utf8').replaceAll('\r\n', '\n');
  const [before, rest] = text.split(START);
  const [, after] = (rest ?? '').split(END);
  expect(
    after,
    `docs/GUIDE.md has no place for the shortcuts, between "${START}" and "${END}"`,
  ).toBeDefined();
  const right = `${before}${START}\n\n${tables.join('\n\n')}\n\n${END}${after}`;
  await expect(right).toMatchFileSnapshot(GUIDE);
});
