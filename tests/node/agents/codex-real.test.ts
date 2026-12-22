/**
 * The real `codex` program against a pretend service: no account, no internet. Off by default,
 * because it needs the program: `REAL_CODEX=$(which codex) npm test -- tests/node/agents/codex-real`
 */
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { AgentDriver, DriverSession } from '../../../src/core/ports';
import { codexDriver } from '../../../src/main/agents/codex';
import { type Bench, bench, needed, until } from './bench';
// @ts-expect-error a plain script without types
import { startFakeResponses } from './fake-responses.mjs';

const file = process.env.REAL_CODEX ?? '';
/** It may still be busy in there, fetching its own plugins. That isn't what's tested. */
const tidy = (folder: string) =>
  rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});

describe.skipIf(!file)('the real Codex program', { timeout: 60_000 }, () => {
  let b: Bench;
  let home: string;
  let codexHome: string;
  let session: DriverSession;
  let driver: AgentDriver;
  let id = '';
  const noted: unknown[] = [];
  let api: { url: string; seen: Array<{ last: string; all: string; model: string }>; close(): void };
  beforeAll(async () => {
    // Not in the system's folder for temporary things: Codex doesn't want its own folder there.
    home = await mkdtemp(path.join(os.homedir(), '.codex-real-'));
    codexHome = home;
    api = await startFakeResponses();
    await writeFile(
      path.join(home, 'config.toml'),
      `model_provider = "pretend"
[model_providers.pretend]
name = "Pretend"
base_url = "${api.url}"
wire_api = "responses"
requires_openai_auth = false
[analytics]
enabled = false
`,
    );
    b = await bench(
      { name: 'Codex' },
      {
        remember: (now) => {
          id = now;
        },
        addNote: async (note) => {
          noted.push(note);
          return { id: 'note_1' } as never;
        },
      },
    );
    driver = codexDriver({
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
        file,
        args: ['app-server'],
        // From nothing, so no sign-in of whoever runs this is anywhere near.
        env: { ...needed, PATH: process.env.PATH ?? '', HOME: codexHome, CODEX_HOME: codexHome },
        program: { names: [], speaks: 'codex', args: [], signIn: [], overrides: [] },
        secrets: [],
      }),
    });
    session = await driver.start(b.context);
  });
  beforeEach(() => {
    b.answer = 'allow';
    b.asked.length = 0;
  });
  afterAll(async () => {
    await session?.close();
    api?.close();
    await b?.clean();
    await tidy(home);
  });
  const step = () => b.items().findLast((i) => i.type === 'tool');

  test('says that nobody is signed in', async () => {
    const empty = await mkdtemp(path.join(os.homedir(), '.codex-empty-'));
    try {
      await writeFile(path.join(empty, 'config.toml'), '[analytics]\nenabled = false\n');
      codexHome = empty;
      await expect(driver.start(b.context)).rejects.toMatchObject({ code: 'sign-in' });
    } finally {
      codexHome = home;
      await tidy(empty);
    }
  });
  test('knows its models and says hello', async () => {
    expect(session.models?.length).toBeGreaterThan(1);
    expect(await session.send({ text: 'hi' })).toMatchObject({ reason: 'done' });
    expect(b.said()).toBe('Hello from the pretend one.');
    expect(api.seen.at(-1)?.all).toContain('Leave a note about every choice.');
  });
  test('asks us before it writes, and shows what it writes', async () => {
    await session.send({ text: 'please write' });
    expect(b.asked).toMatchObject([{ about: { kind: 'edit', paths: ['new.ts', 'src/cart.ts'] } }]);
    expect(existsSync(path.join(b.root, 'new.ts'))).toBe(true);
    expect(await readFile(path.join(b.root, 'src/cart.ts'), 'utf8')).toContain('return 2');
    expect(step()).toMatchObject({
      kind: 'edit',
      status: 'done',
      edits: [
        { path: 'new.ts', before: null, after: 'export const made = true;\n' },
        {
          path: 'src/cart.ts',
          before: 'export function total() {\n  return 1;\n}\n',
          after: 'export function total() {\n  return 2;\n}\n',
        },
      ],
    });
    expect(b.announced).toEqual(expect.arrayContaining(['new.ts', 'src/cart.ts']));
  });
  test('reading needs no question', async () => {
    await session.send({ text: 'please look' });
    expect(b.asked).toEqual([]);
    expect(step()).toMatchObject({ kind: 'read', status: 'done', places: [{ path: 'src/cart.ts' }] });
  });
  test('a no to a command holds, and a yes runs it', async () => {
    b.answer = 'deny';
    await session.send({ text: 'please run' });
    expect(b.asked).toMatchObject([
      { title: 'Run touch made.txt', risk: 'high', about: { kind: 'run', command: 'touch made.txt' } },
    ]);
    expect(existsSync(path.join(b.root, 'made.txt'))).toBe(false);
    expect(step()).toMatchObject({ status: 'failed' });
    b.answer = 'allow';
    await session.send({ text: 'please run' });
    expect(existsSync(path.join(b.root, 'made.txt'))).toBe(true);
    expect(step()).toMatchObject({ status: 'done' });
  });
  test('asks before it goes outside the project', async () => {
    await session.setMode?.('folder');
    b.answer = 'deny';
    await session.send({ text: 'please leave' });
    expect(b.asked).toMatchObject([{ risk: 'high', about: { kind: 'run' } }]);
    expect(b.asked[0]?.detail).toContain('May I write next to the project?');
    expect(existsSync(path.join(b.root, '../outside.txt'))).toBe(false);
    await session.setMode?.('ask');
  });
  test('leaves a note with our own tool, without asking', async () => {
    await session.send({ text: 'please note' });
    expect(b.asked).toEqual([]);
    expect(step()).toMatchObject({ kind: 'note', status: 'done', title: 'Note: One is enough' });
  });
  test('stops, and still knows the conversation', async () => {
    const turn = session.send({ text: 'please wait' });
    await until(() => b.said().includes('I am slow'), 20_000);
    await session.stop();
    expect(await turn).toMatchObject({ reason: 'stopped' });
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
