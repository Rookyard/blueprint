import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Computer, thisComputer } from '../../../src/main/agents/find';
import { createAgentHost, type HostParts } from '../../../src/main/agents/host';
import type { Vault } from '../../../src/main/agents/keys';
import { DiskFolder } from '../../../src/main/platform/disk';
import type { ConnectedAgent } from '../../../src/shared';
import { until } from './bench';

const vault: Vault = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(text).reverse(),
  decryptString: (bytes) => Buffer.from(bytes).reverse().toString(),
};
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
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, ANTHROPIC_API_KEY: 'from-the-computer' },
  };
});
afterEach(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));

/** A program that answers the way the given shell lines say. */
async function install(name: string, lines: string) {
  const file = path.join(bin, name);
  await writeFile(file, `#!/bin/sh\n${lines}\n`);
  await chmod(file, 0o755);
}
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

describe.skipIf(process.platform === 'win32')('the desktop side of agents', () => {
  test('finds programs, their version and whether they say they are signed in', async () => {
    await install(
      'claude',
      `case "$1" in --version) echo "2.1.355 (Claude Code)";; auth) echo '{"loggedIn": true, "authMethod": "claude.ai"}';; esac`,
    );
    await install(
      'codex',
      `case "$1" in --version) echo "codex-cli 0.150.0";; login) echo "Not logged in" >&2; exit 1;; esac`,
    );
    await install('gemini', 'echo 0.71.1');
    await install('goose', 'echo "goose version:v3.24.1"');
    await install('copilot', 'echo "copilot version: v1.34.1"');
    await install('opencode', 'exit 3');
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
      await install('claude', `echo "$CLAUDE_CONFIG_DIR $* key=$ANTHROPIC_API_KEY" >> "${home}/log"`);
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
        command: `"${path.join(bin, 'codex')}" login`,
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
