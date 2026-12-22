/**
 * The real `claude` program against a pretend service: no account, no internet. Off by default,
 * because it needs the program: `REAL_CLAUDE=$(which claude) npm test -- tests/node/agents/claude-real`
 */
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { AgentDriver, DriverSession } from '../../../src/core/ports';
import { claudeDriver } from '../../../src/main/agents/claude-code';
import { type Bench, bench, needed, until } from './bench';
// @ts-expect-error a plain script without types
import { startFakeApi } from './fake-api.mjs';

const file = process.env.REAL_CLAUDE ?? '';

describe.skipIf(!file)('the real Claude Code program', { timeout: 60_000 }, () => {
  let b: Bench;
  let home: string;
  let session: DriverSession;
  let driver: AgentDriver;
  let id = '';
  let api: {
    url: string;
    seen: Array<{ last: string; all: string; system: string; tools: string[] }>;
    close(): void;
  };
  beforeAll(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'claude-home-'));
    const remember = (now: string) => {
      id = now;
    };
    b = await bench({ name: 'Claude Code' }, { remember });
    api = await startFakeApi(b.root);
    driver = claudeDriver({
      handles: () => true,
      extras: {
        // Its tools don't matter here, so it ends right away. The words about them do.
        bridge: async () => ({
          name: 'blueprint',
          command: process.execPath,
          args: ['-e', ''],
          env: {},
          close: async () => {},
        }),
        guide: () => 'Leave a note about every choice.',
      },
      prepare: async () => ({
        file,
        args: [],
        // From nothing, so no sign-in of whoever runs this is anywhere near.
        env: {
          ...needed,
          PATH: process.env.PATH ?? '',
          HOME: home,
          CLAUDE_CONFIG_DIR: path.join(home, 'config'),
          ANTHROPIC_BASE_URL: api.url,
          ANTHROPIC_API_KEY: 'pretend',
          DISABLE_AUTOUPDATER: '1',
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        },
        program: { names: [], speaks: 'claude', args: [], signIn: [], overrides: [] },
        secrets: [],
      }),
    });
    session = await driver.start(b.context);
  });
  afterAll(async () => {
    await session?.close();
    api?.close();
    await b?.clean();
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });

  test('knows its models and says hello', async () => {
    expect(session.models?.length).toBeGreaterThan(1);
    expect(await session.send({ text: 'hi' })).toMatchObject({ reason: 'done' });
    expect(b.said()).toBe('Hello from the pretend service.');
    expect(api.seen.at(-1)?.system).toContain('Leave a note about every choice.');
  });
  test('asks us before it writes, and shows the file while typing', async () => {
    await session.send({ text: 'please write' });
    expect(b.asked).toMatchObject([
      { title: 'Write new.ts', risk: 'low', about: { kind: 'edit', paths: ['new.ts'] } },
    ]);
    expect(existsSync(path.join(b.root, 'new.ts'))).toBe(true);
    expect(b.items().find((i) => i.type === 'tool')).toMatchObject({
      status: 'done',
      edits: [{ path: 'new.ts', before: null, after: 'export const made = true;\n' }],
    });
    expect(b.focus.some((f) => f?.draft?.startsWith('export'))).toBe(true);
    expect(b.announced).toContain('new.ts');
  });
  test('a no to a command holds', async () => {
    b.answer = 'deny';
    await session.send({ text: 'please run' });
    b.answer = 'allow';
    expect(b.asked.at(-1)).toMatchObject({ title: 'Run touch made.txt', risk: 'high' });
    expect(existsSync(path.join(b.root, 'made.txt'))).toBe(false);
  });
  test('stops, and still knows the conversation', async () => {
    const turn = session.send({ text: 'please wait' });
    await until(() => b.said().includes('I am slow'), 20_000);
    await session.stop();
    expect(await turn).toEqual({ reason: 'stopped' });
    await session.setMode?.('plan');
    expect(await session.send({ text: 'hi again' })).toMatchObject({ reason: 'done' });
    expect(api.seen.at(-1)?.all).toContain('please write');
  });
  test('picks up where it left off another day, and says so when it cannot', async () => {
    await session.close();
    expect(id).not.toBe('');
    session = await driver.start({ ...b.context, resume: id });
    expect(session.resumed).toBe(true);
    await session.send({ text: 'hi' });
    expect(api.seen.at(-1)?.all).toContain('please write');
    await session.close();
    session = await driver.start({ ...b.context, resume: '5e0c0000-0000-4000-8000-000000000009' });
    expect(session.resumed).toBe(false);
    expect(await session.send({ text: 'hi' })).toMatchObject({ reason: 'done' });
    expect(api.seen.at(-1)?.all).not.toContain('please write');
  });
});
