/**
 * The real Gemini CLI and OpenCode against a pretend service: no account, no internet. Off by default,
 * because it needs the programs: `REAL_GEMINI=$(which gemini) REAL_OPENCODE=$(which opencode)
 * npm test -- tests/node/agents/acp-real`
 */
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { AgentDriver, DriverSession } from '../../../src/core/ports';
import { acpDriver } from '../../../src/main/agents/acp';
import { type Bench, bench, needed } from './bench';
// @ts-expect-error a plain script without types
import { startFakeChat } from './fake-chat.mjs';

interface Api {
  url: string;
  seen: Array<{ url: string; last: string; all: string; tools: string[] }>;
  close(): void;
}
const PROGRAMS = [
  {
    name: 'Gemini CLI',
    file: process.env.REAL_GEMINI ?? '',
    args: ['--acp'],
    key: 'pretend',
    program: { methods: { key: 'gemini-api-key' }, readsItself: true },
    env: (home: string, api: Api) => ({
      GEMINI_CLI_HOME: home,
      GEMINI_API_KEY: 'pretend',
      GOOGLE_GEMINI_BASE_URL: api.url,
      GEMINI_TELEMETRY_ENABLED: 'false',
    }),
    prepare: async (home: string, _api: Api, root: string) => {
      await mkdir(path.join(home, '.gemini'), { recursive: true });
      // It only starts tool servers, ours too, in a folder that the person trusted in Gemini CLI itself.
      await writeFile(
        path.join(home, '.gemini/trustedFolders.json'),
        JSON.stringify({ [root]: 'TRUST_FOLDER' }),
      );
      const settings = { privacy: { usageStatisticsEnabled: false }, general: { enableAutoUpdate: false } };
      await writeFile(path.join(home, '.gemini/settings.json'), JSON.stringify(settings));
    },
  },
  {
    name: 'OpenCode',
    file: process.env.REAL_OPENCODE ?? '',
    args: ['acp'],
    key: undefined,
    program: {},
    env: (home: string) => ({
      XDG_CONFIG_HOME: path.join(home, 'config'),
      XDG_DATA_HOME: path.join(home, 'data'),
      XDG_CACHE_HOME: path.join(home, 'cache'),
      XDG_STATE_HOME: path.join(home, 'state'),
      OPENCODE_CONFIG: path.join(home, 'opencode.json'),
      OPENCODE_DISABLE_AUTOUPDATE: '1',
      OPENCODE_DISABLE_MODELS_FETCH: '1',
      OPENCODE_DISABLE_DEFAULT_PLUGINS: '1',
      OPENCODE_DISABLE_LSP_DOWNLOAD: '1',
    }),
    prepare: async (home: string, api: Api) => {
      const provider = {
        npm: '@ai-sdk/openai-compatible',
        name: 'Pretend',
        options: { baseURL: `${api.url}/v1`, apiKey: 'pretend' },
        models: { pretend: { name: 'Pretend' } },
      };
      const config = {
        model: 'pretend/pretend',
        small_model: 'pretend/pretend',
        share: 'disabled',
        autoupdate: false,
        provider: { pretend: provider },
        permission: { edit: 'ask', bash: 'ask' },
      };
      await writeFile(path.join(home, 'opencode.json'), JSON.stringify(config));
    },
  },
];

for (const program of PROGRAMS)
  describe.skipIf(!program.file)(`the real ${program.name}`, { timeout: 60_000 }, () => {
    let b: Bench;
    let home: string;
    let session: DriverSession;
    let driver: AgentDriver;
    let api: Api;
    beforeAll(async () => {
      home = await mkdtemp(path.join(os.tmpdir(), 'acp-home-'));
      b = await bench({ name: program.name, ...(program.key ? { auth: 'api-key', hasKey: true } : {}) });
      // Programs tell the model where the folder really is, without links and short names.
      api = await startFakeChat(realpathSync.native(b.root));
      await program.prepare(home, api, realpathSync.native(b.root));
      driver = acpDriver({
        handles: () => true,
        extras: {
          bridge: async () => ({
            name: 'blueprint',
            command: process.execPath,
            args: [path.resolve('tests/node/agents/note-server.mjs')],
            env: {},
            close: async () => {},
          }),
          guide: () => 'Leave a note about every choice.',
        },
        prepare: async () => ({
          file: program.file,
          args: program.args,
          // From nothing, so no sign-in of whoever runs this is anywhere near.
          env: { ...needed, PATH: process.env.PATH ?? '', HOME: home, ...program.env(home, api) },
          program: {
            names: [],
            speaks: 'acp',
            args: program.args,
            signIn: [],
            overrides: [],
            ...program.program,
          },
          secrets: [],
        }),
      });
      session = await driver.start({ ...b.context, key: async () => program.key ?? null });
    }, 60_000);
    beforeEach(() => {
      b.answer = 'allow';
      b.asked.length = 0;
    });
    afterAll(async () => {
      await session?.close();
      api?.close();
      await b?.clean();
      await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
    }, 30_000);

    test('says hello, and has our tools', async () => {
      expect(await session.send({ text: 'hi' })).toMatchObject({ reason: 'done' });
      expect(b.said()).toBe('Hello from the pretend one.');
      expect(api.seen.flatMap((s) => s.tools).join()).toContain('leave_note');
    });
    test('asks us before it writes, and shows what it writes', async () => {
      await session.send({ text: 'please write' });
      expect(b.asked).toMatchObject([{ about: { kind: 'edit', paths: ['new.ts'] } }]);
      expect(existsSync(path.join(b.root, 'new.ts'))).toBe(true);
      expect(b.items().findLast((i) => i.type === 'tool')).toMatchObject({
        kind: 'edit',
        status: 'done',
        edits: [{ path: 'new.ts', after: 'export const made = true;\n' }],
      });
    });
    test('a no to a command holds, and a yes runs it', async () => {
      b.answer = 'deny';
      await session.send({ text: 'please run' });
      expect(b.asked).toMatchObject([{ risk: 'high', about: { kind: 'run', command: 'touch made.txt' } }]);
      expect(existsSync(path.join(b.root, 'made.txt'))).toBe(false);
      b.answer = 'allow';
      await session.send({ text: 'please run' });
      expect(existsSync(path.join(b.root, 'made.txt'))).toBe(true);
    });
  });
