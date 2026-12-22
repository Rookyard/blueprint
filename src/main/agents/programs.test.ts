import { describe, expect, test } from 'vitest';
import { agentCatalog } from '../../core/agents/catalog';
import type { ConnectedAgent } from '../../shared';
import type { Computer } from './find';
import { prepare, programs, signInCommand, splitCommand } from './programs';

const npm = 'C:\\Users\\sam\\AppData\\Roaming\\npm';
const pc: Computer = {
  platform: 'win32',
  home: 'C:\\Users\\sam',
  env: {
    APPDATA: 'C:\\Users\\sam\\AppData\\Roaming',
    PATH: 'C:\\Windows',
    OPENAI_API_KEY: 'mine',
    ANTHROPIC_API_KEY: 'mine',
  },
  storedPaths: async () => [npm],
  exists: async (file) =>
    [
      `${npm}\\codex.cmd`,
      `${npm}\\claude.cmd`,
      `${npm}\\my-agent.exe`,
      'C:\\Users\\sam\\.local\\bin\\agy.exe',
    ].includes(file),
};
const agent = (more: Partial<ConnectedAgent>): ConnectedAgent => ({
  id: 'a',
  kind: 'claude-code',
  name: 'Mine',
  color: 0,
  auth: 'own-sign-in',
  hasKey: false,
  addedAt: '',
  ...more,
});

describe('what a program is given', () => {
  test("the first account uses the computer's own settings, untouched", async () => {
    const { env, args } = await prepare(agent({ kind: 'codex' }), null, pc);
    expect(args).toEqual(['app-server']);
    expect(env.OPENAI_API_KEY).toBe('mine');
    expect(env.CODEX_HOME).toBeUndefined();
  });
  test('a second account gets its folder, and no key that would win over its own sign-in', async () => {
    const { env } = await prepare(agent({ kind: 'codex', profileFolder: 'C:\\p' }), null, pc);
    expect(env.CODEX_HOME).toBe('C:\\p');
    expect(env.OPENAI_API_KEY).toBeUndefined();
  });
  test('a key goes in through its documented variable, and is known as a secret', async () => {
    const { env, secrets, args } = await prepare(agent({ auth: 'api-key' }), 'sk-1', pc);
    expect(env.ANTHROPIC_API_KEY).toBe('sk-1');
    expect(secrets).toEqual(['sk-1']);
    expect(args.join()).not.toContain('sk-1');
    await expect(prepare(agent({ auth: 'api-key' }), null, pc)).rejects.toMatchObject({ code: 'no-key' });
    await expect(prepare(agent({ kind: 'codex', auth: 'api-key' }), 'sk-1', pc)).rejects.toThrow(
      'signs in by itself',
    );
  });
  test('an own command is found by name or full path, never relative to a project', async () => {
    const custom = (address: string) => prepare(agent({ kind: 'custom', address }), null, pc);
    expect(await custom('my-agent acp --profile "two words"')).toMatchObject({
      file: `${npm}\\my-agent.exe`,
      args: ['acp', '--profile', 'two words'],
    });
    expect((await custom(`"${npm}\\my-agent.exe" acp`)).args).toEqual(['acp']);
    for (const bad of ['.\\my-agent.exe acp', 'sub\\my-agent.exe', 'missing', '', 'C:\\nope.exe']) {
      await expect(custom(bad)).rejects.toMatchObject({ code: 'not-installed' });
    }
  });
});

test('splits a typed command', () => {
  expect(splitCommand('  a "b c" d="e f"  ')).toEqual(['a', 'b c', 'd=e f']);
});

test('the sign-in command is short when the terminal would find it', async () => {
  const { codex, antigravity } = programs;
  if (!codex || !antigravity) throw new Error('missing');
  expect(await signInCommand(`${npm}\\codex.cmd`, codex, pc)).toEqual({ command: 'codex login' });
  expect(await signInCommand('C:\\Users\\sam\\.local\\bin\\agy.exe', antigravity, pc)).toEqual({
    command: '& "C:\\Users\\sam\\.local\\bin\\agy.exe" acp --login',
    shell: 'powershell',
  });
});

test('outside Windows the very program that was found is signed in, not one with the same name', async () => {
  const { codex } = programs;
  if (!codex) throw new Error('missing');
  const linux: Computer = { ...pc, platform: 'linux', env: { PATH: '/one' }, exists: async () => true };
  expect(await signInCommand('/one/codex', codex, linux)).toEqual({ command: '"/one/codex" login' });
});

test('the catalog and the programs agree', () => {
  for (const info of agentCatalog) {
    if (info.connect !== 'installed' || info.kind === 'custom') continue;
    const program = programs[info.kind];
    expect(program, info.kind).toBeDefined();
    expect(Boolean(info.takesKey), info.kind).toBe(Boolean(program?.keyVariable));
    expect(info.accounts, info.kind).toBe(program?.profileVariable ? 'many' : 'one');
    expect(info.signIn?.command).toBe([program?.names[0], ...(program?.signIn ?? [])].join(' '));
    expect(info.install?.docs).toMatch(/^https:/);
  }
});

test.each([
  [
    'claude-code',
    { code: 0, output: '{"authMethod": "api_key"}' },
    { signedIn: 'yes', signedInWith: 'api-key' },
  ],
  ['claude-code', { code: 1, output: '{"authMethod": "none"}' }, { signedIn: 'no' }],
  ['claude-code', { code: 2, output: 'unknown command' }, { signedIn: 'unknown' }],
  ['codex', { code: 0, output: 'Logged in using ChatGPT' }, { signedIn: 'yes', signedInWith: 'plan' }],
  ['codex', { code: 1, output: 'Not logged in' }, { signedIn: 'no' }],
])('%s says %j', (kind, result, wanted) => {
  expect(programs[kind]?.status?.read(result)).toEqual(wanted);
});
