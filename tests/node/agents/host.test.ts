import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { kindInfo } from '../../../src/core/agents/catalog';
import { type Computer, thisComputer } from '../../../src/main/agents/find';
import { createAgentHost, type HostParts } from '../../../src/main/agents/host';
import type { Vault } from '../../../src/main/agents/keys';
import { DiskFolder } from '../../../src/main/platform/disk';
import type { ConnectedAgent } from '../../../src/shared';
import { until } from './bench';
import { installCode } from './shim';

// Every test brings its own vault. The real Electron is a download of 100 MB that nobody needs here.
vi.mock('electron', () => ({}));

const windows = process.platform === 'win32';

const vault: Vault = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(text).reverse(),
  decryptString: (bytes) => Buffer.from(bytes).reverse().toString(),
};
/** What Windows needs to start anything, without where this computer's own programs are. */
const own = Object.entries(thisComputer.env).filter(([name]) => !/^path$/i.test(name));
let home = '';
let bin = '';
let computer: Computer;
beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'host '));
  bin = path.join(home, 'bin');
  await mkdir(bin);
  await mkdir(path.join(home, 'data'));
  computer = {
    ...thisComputer,
    home,
    env: {
      ...(windows ? Object.fromEntries(own) : {}),
      PATH: windows ? `${bin};${path.dirname(process.execPath)}` : `${bin}:/usr/bin:/bin`,
      HOME: home,
      ANTHROPIC_API_KEY: 'from-the-computer',
    },
  };
});
afterEach(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));

/** A program that answers the way these lines say. `$1` is the first thing it was asked. */
const install = (name: string, lines: string) =>
  installCode(bin, name, `const [$1, ...rest] = process.argv.slice(2);\n${lines}\n`);
const host = (parts: HostParts = {}) =>
  createAgentHost(new DiskFolder(path.join(home, 'data')), { computer, vault: () => vault, ...parts });
const agent = (more: Partial<ConnectedAgent> = {}): ConnectedAgent => ({
  id: 'agent_1',
  kind: 'claude-code',
  name: 'Claude Code',
  color: 0,
  auth: 'own-sign-in',
  hasKey: false,
  addedAt: '',
  ...more,
});

describe('the desktop side of agents', () => {
  test('finds programs, their version and whether they say they are signed in', async () => {
    await install(
      'claude',
      `if ($1 === '--version') console.log('2.1.355 (Claude Code)');
       if ($1 === 'auth') console.log('{"loggedIn": true, "authMethod": "claude.ai"}');`,
    );
    await install(
      'codex',
      `if ($1 === '--version') console.log('codex-cli 0.150.0');
       if ($1 === 'login') { console.error('Not logged in'); process.exitCode = 1; }`,
    );
    await install('gemini', "console.log('0.71.1')");
    await install('goose', "console.log('goose version:v3.24.1')");
    await install('copilot', "console.log('copilot version: v1.34.1')");
    await install('opencode', 'process.exit(3)');
    const found = Object.fromEntries((await host().detect()).map((d) => [d.kind, d]));
    expect(found).toMatchObject({
      'claude-code': { found: true, version: '2.1.355', signedIn: 'yes', signedInWith: 'plan' },
      codex: { found: true, version: '0.150.0', signedIn: 'no' },
      'gemini-cli': { found: true, version: '0.71.1', signedIn: 'unknown' },
      opencode: { found: true, problem: expect.stringContaining('stopped with an error') },
      // Same name, other program: a database tool, and an older tool for cloud services.
      goose: { found: false },
      copilot: { found: false },
      antigravity: { found: false },
    });
    expect(found.custom).toBeUndefined();
  });

  test('one damaged entry in the saved list does not take the others with it', async () => {
    await writeFile(
      path.join(home, 'data/agents.json'),
      JSON.stringify([{ id: 1 }, null, agent({ color: 99 })]),
    );
    expect(await host().load()).toMatchObject([{ id: 'agent_1', color: 0 }]);
  });

  describe('a second account', () => {
    test('has its own folder, is signed out and removed with the agent, and leaves others alone', async () => {
      await install(
        'claude',
        `import { appendFileSync } from 'node:fs';
         const { CLAUDE_CONFIG_DIR, ANTHROPIC_API_KEY = '' } = process.env;
         const line = [CLAUDE_CONFIG_DIR, $1, ...rest, 'key=' + ANTHROPIC_API_KEY].join(' ');
         appendFileSync(${JSON.stringify(path.join(home, 'log'))}, line + '\\n');`,
      );
      const h = host();
      const folder = (await h.makeProfile('agent_2', 'claude-code')) as string;
      await writeFile(path.join(folder, 'token'), 'x');
      const other = path.join(home, 'my-own-folder');
      await mkdir(other);
      const two = agent({ id: 'agent_2', profileFolder: folder });
      const foreign = agent({ id: 'agent_3', profileFolder: other });
      await h.save([agent(), two, foreign]);
      await h.save([agent()]);
      await until(() => !existsSync(folder));
      expect(await readFile(path.join(home, 'log'), 'utf8')).toBe(`${folder} auth logout key=\n`);
      expect(existsSync(other)).toBe(true);
    });
    test('is refused for programs that keep one, and for ids that are paths', async () => {
      await expect(host().makeProfile('agent_2', 'copilot')).rejects.toMatchObject({ code: 'one-account' });
      await expect(host().makeProfile('../../x', 'codex')).rejects.toThrow();
    });
  });

  test("signing in runs the program's own command in the account's own folder", async () => {
    await install('codex', '');
    const opened: unknown[] = [];
    const h = host({
      terminal: {
        start: async (input) => {
          opened.push(input);
          return { id: 't1' };
        },
      },
    });
    expect(await h.signIn(agent({ kind: 'codex', name: 'Codex, work', profileFolder: '/p' }))).toEqual({
      terminalId: 't1',
    });
    expect(opened).toEqual([
      {
        // Windows finds it by name. Elsewhere a login shell could find another one.
        command: windows ? 'codex login' : `"${path.join(bin, 'codex')}" login`,
        title: 'Sign in: Codex, work',
        env: { CODEX_HOME: '/p' },
        cwd: home,
      },
    ]);
    await expect(h.signIn(agent({ kind: 'gemini-cli' }))).rejects.toMatchObject({ code: 'not-installed' });
    await expect(host().signIn(agent({ kind: 'codex' }))).rejects.toMatchObject({
      hint: expect.stringMatching(/codex"? login/),
    });
  });

  test('every kind in the catalog that can be connected has a driver', () => {
    const { drivers } = host();
    for (const kind of [
      'claude-code',
      'codex',
      'gemini-cli',
      'copilot',
      'antigravity',
      'grok-build',
      'opencode',
      'goose',
      'custom',
      'practice',
    ]) {
      expect(
        drivers.filter((d) => d.handles(agent({ kind }))),
        kind,
      ).toHaveLength(1);
    }
  });
});

/** A terminal that only keeps what would be typed into it. */
const noting = (opened: string[]) => async (input: { command: string }) => {
  opened.push(input.command);
  return { id: 't' };
};
const CLAUDE = `if ($1 === '--version') console.log('2.1.355 (Claude Code)');
  if ($1 === 'auth') { console.log('{"authMethod": "none"}'); process.exit(1); }`;

// The pretend programs are scripts, and on Windows the apps bring real ones. There,
// `tests/windows/desktop-apps.ps1` does the same with the installed app.
describe.skipIf(windows)('what a desktop app brings along', () => {
  const app = (...inside: string[]) => path.join(home, 'Applications', ...inside);
  const brought = (version: string) =>
    path.join(home, 'Library/Application Support/Claude/claude-code', version);
  const put = async (folder: string, name: string, lines: string) => {
    await mkdir(folder, { recursive: true });
    return installCode(folder, name, `const [$1, ...rest] = process.argv.slice(2);\n${lines}\n`);
  };
  beforeEach(() => {
    computer = {
      ...computer,
      platform: 'darwin',
      list: thisComputer.list,
      linux: undefined,
      refresh: undefined,
    };
  });

  test('it is found, says where it came from, and can be signed in to', async () => {
    await mkdir(app('Claude.app/Contents'), { recursive: true });
    await writeFile(app('Claude.app/Contents/Info.plist'), '');
    const file = await put(brought('2.1.355'), 'claude', CLAUDE);
    const opened: string[] = [];
    const h = host({ terminal: { start: noting(opened) } });
    expect(await h.detect('claude-code')).toEqual([
      {
        kind: 'claude-code',
        found: true,
        program: file,
        version: '2.1.355',
        signedIn: 'no',
        from: 'desktop-app',
        desktopApp: { name: 'Claude' },
      },
    ]);
    await h.signIn(agent());
    expect(opened).toEqual([`"${file}" auth login`]);
  });

  test('a normal install goes first, unless it no longer starts', async () => {
    const file = await put(brought('2.1.355'), 'claude', CLAUDE);
    await install('claude', CLAUDE);
    expect((await host().detect('claude-code'))[0]).toMatchObject({ program: path.join(bin, 'claude') });
    await install('claude', 'process.exit(3);');
    expect((await host().detect('claude-code'))[0]).toMatchObject({ program: file, from: 'desktop-app' });
    const driver = host().drivers.find((d) => d.handles(agent()));
    expect(driver).toBeDefined();
  });

  test('an update that takes the old copy away is no trouble: the next start finds the new one', async () => {
    await put(brought('2.1.9'), 'claude', CLAUDE);
    const opened: string[] = [];
    const h = host({ terminal: { start: noting(opened) } });
    await h.signIn(agent());
    await rm(brought('2.1.9'), { recursive: true });
    await put(brought('2.1.10'), 'claude', CLAUDE);
    await h.signIn(agent());
    expect(opened.map((line) => /2\.1\.\d+/.exec(line)?.[0])).toEqual(['2.1.9', '2.1.10']);
  });

  test('a copy that may not be started is passed over for the next, and then said out loud', async () => {
    const resources = 'ChatGPT.app/Contents/Resources';
    await mkdir(app(resources), { recursive: true });
    await writeFile(app(resources, 'codex'), 'not a program', { mode: 0o755 });
    const [locked] = await host().detect('codex');
    expect(locked).toMatchObject({ found: false, desktopApp: { name: 'ChatGPT', why: 'locked' } });
    expect(locked?.looked).toContain(bin);
    const old = await put(app('Codex.app/Contents/Resources'), 'codex', "console.log('codex-cli 0.179.0');");
    expect((await host().detect('codex'))[0]).toMatchObject({
      program: old,
      desktopApp: { name: 'ChatGPT' },
    });
  });

  test('picking the app takes the program inside it, and never opens the app itself', async () => {
    const inside = await put(
      app('ChatGPT.app/Contents/Resources'),
      'codex',
      "console.log('codex-cli 0.179.0');",
    );
    const pick = (file: string) => host({ pickFile: async () => file });
    expect(await pick(app('ChatGPT.app')).pickProgram('codex')).toMatchObject({
      found: true,
      program: inside,
    });
    const ran = path.join(home, 'ran');
    await put(
      app('Claude.app/Contents/MacOS'),
      'Claude',
      `import('fs').then(f => f.writeFileSync('${ran}', ''))`,
    );
    await mkdir(app('Claude.app/Contents/Resources'), { recursive: true });
    await writeFile(app('Claude.app/Contents/Resources/app.asar'), '');
    for (const file of ['Claude.app', 'Claude.app/Contents/MacOS/Claude'])
      await expect(pick(app(file)).pickProgram('claude-code')).rejects.toMatchObject({
        code: 'wrong-program',
      });
    expect(existsSync(ran)).toBe(false);
  });
});

describe('a program somewhere else', () => {
  test('the one that was picked is remembered, goes first, and can be forgotten', async () => {
    const other = path.join(home, 'my tools');
    const usual = await install('claude', CLAUDE);
    const file = await installCode(other, 'claude', CLAUDE.replaceAll('$1', 'process.argv[2]'));
    expect(await host({ pickFile: async () => null }).pickProgram('claude-code')).toBeNull();
    const picked = await host({ pickFile: async () => file }).pickProgram('claude-code');
    expect(picked).toMatchObject({ found: true, program: file, from: 'picked', signedIn: 'no' });
    // A new start of the app still knows.
    expect((await host().detect('claude-code'))[0]).toMatchObject({ program: file });
    expect(await host().forgetProgram('claude-code')).toMatchObject({ program: usual });
    // One that was taken away since isn't the end of it either.
    await host({ pickFile: async () => file }).pickProgram('claude-code');
    await rm(other, { recursive: true });
    expect((await host().detect('claude-code'))[0]).toMatchObject({ program: usual });
  });
  test('the wrong file is refused with what it said, and not remembered', async () => {
    const git = await installCode(path.join(home, 'x'), 'git', "console.log('git version 2.49.0');");
    const h = host({ pickFile: async () => git });
    await expect(h.pickProgram('claude-code')).rejects.toThrow(
      'That isn\'t Claude Code. It says "git version 2.49.0".',
    );
    await expect(h.pickProgram('gemini-cli')).rejects.toMatchObject({ code: 'wrong-program' });
    expect((await h.detect('claude-code'))[0]).toMatchObject({ found: false });
  });
});

test('installing runs the command from the catalog and nothing else, and ends when it does', async () => {
  const opened: Array<{ command: string; shell?: string }> = [];
  const h = host({ terminal: { start: async (input) => ({ id: `t${opened.push(input) + 1}` }) } });
  expect(await h.install('claude-code')).toEqual({ terminalId: 't2' });
  expect(opened[0]?.command).toBe(`${kindInfo('claude-code')?.install?.command}; exit`);
  expect(opened[0]?.shell).toBe(windows ? 'powershell' : undefined);
  for (const kind of ['custom', 'practice', 'rm -rf /'])
    await expect(h.install(kind)).rejects.toMatchObject({ code: 'no-install' });
  await expect(host().install('claude-code')).rejects.toMatchObject({ code: 'no-terminal' });
});

test('something installed while the app is open is found without starting it again', async () => {
  const later = path.join(home, 'later');
  let paths: string[] = [];
  computer.storedPaths = async () => paths;
  const h = host();
  expect((await h.detect('claude-code'))[0]?.found).toBe(false);
  await installCode(later, 'claude', CLAUDE.replaceAll('$1', 'process.argv[2]'));
  paths = [later];
  expect((await h.detect('claude-code'))[0]?.found).toBe(true);
});
