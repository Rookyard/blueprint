/**
 * Everything between a message and the screen, with nothing swapped out but the maker's program: the
 * conversations, a project on a real disk, each driver, and the bridge that lets agents leave notes.
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { bridgeFor } from '../../../src/bridge';
import { agentGuide } from '../../../src/core/agents/drivers/guide';
import { AgentsService } from '../../../src/core/agents/service';
import { readHere } from '../../../src/core/analysis/service';
import { Emitter } from '../../../src/core/emitter';
import type { AgentDriver } from '../../../src/core/ports';
import { OpenProject } from '../../../src/core/project';
import { acpDriver } from '../../../src/main/agents/acp';
import { claudeDriver } from '../../../src/main/agents/claude-code';
import { codexDriver } from '../../../src/main/agents/codex';
import type { Extras } from '../../../src/main/agents/conversation';
import type { Ready } from '../../../src/main/agents/programs';
import { DiskFolder } from '../../../src/main/platform/disk';
import type { ChatItem, ConnectedAgent, Settings } from '../../../src/shared';
import { defaultSettings } from '../../../src/shared';
import { until } from './bench';
import { installFake } from './shim';

const KINDS = ['claude', 'codex', 'acp'] as const;
/** Windows itself can't start programs without a few of these. */
const bare =
  process.platform === 'win32'
    ? Object.fromEntries(
        ['SystemRoot', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP'].flatMap((name) =>
          process.env[name] ? [[name, process.env[name]]] : [],
        ),
      )
    : { PATH: '/usr/bin:/bin' };
const here = (name: string) => path.resolve('tests/node/agents', name);
let built = '';
let home = '';
beforeAll(async () => {
  built = await mkdtemp(path.join(os.tmpdir(), 'bridge-built-'));
  await build({
    configFile: false,
    logLevel: 'silent',
    ssr: { noExternal: true },
    build: {
      ssr: 'src/bridge/process.ts',
      outDir: built,
      target: 'node22',
      rollupOptions: { output: { entryFileNames: 'bridge.mjs' } },
    },
  });
}, 60_000);
afterAll(() => rm(built, { recursive: true, force: true }));

const closing: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
  await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

/** The app without its window. Opening twice in the same home is closing the app and starting it again. */
async function app(ask: Settings['agents']['ask'], mode = '') {
  const settings = defaultSettings();
  settings.agents.ask = ask;
  const emitter = new Emitter();
  const root = path.join(home, 'shop');
  const project = new OpenProject(
    {
      id: 'shop',
      root,
      isSample: false,
      folder: new DiskFolder(root),
      data: new DiskFolder(path.join(home, 'data')),
      hide: () => settings.files.hide,
      readGraph: readHere(new DiskFolder(root)),
      trash: async () => {},
    },
    emitter,
  );
  await project.start();
  const extras: Extras = {
    bridge: (context) =>
      bridgeFor(context, { command: process.execPath, script: path.join(built, 'bridge.mjs') }),
    guide: agentGuide,
  };
  const parts = (kind: (typeof KINDS)[number]) => ({
    handles: (agent: ConnectedAgent) => agent.kind === kind,
    extras,
    prepare: async (): Promise<Ready> => {
      // A program of its own, the way it's found on a computer.
      const file = await installFake(home, kind, here(`fake-${kind}.mjs`));
      return {
        file,
        args: [],
        // Nothing of whoever runs this, so no real program and no real sign-in is anywhere near.
        env: { ...bare, HOME: home, FAKE_MODE: mode },
        program: { names: [], speaks: kind, args: [], signIn: [], overrides: [] },
        secrets: [],
      };
    },
  });
  const drivers: AgentDriver[] = [
    claudeDriver(parts('claude')),
    codexDriver(parts('codex')),
    acpDriver(parts('acp')),
  ];
  const agents = KINDS.map(
    (kind, color): ConnectedAgent => ({
      id: kind,
      kind,
      name: kind.toUpperCase(),
      color,
      auth: 'own-sign-in',
      hasKey: false,
      addedAt: '',
    }),
  );
  const service = new AgentsService(
    {
      drivers,
      detect: async () => [],
      load: async () => agents,
      save: async () => {},
      setKey: async () => {},
      key: async () => null,
      makeProfile: async () => undefined,
      signIn: async () => ({ terminalId: '' }),
      install: async () => ({ terminalId: '' }),
      pickProgram: async () => null,
      forgetProgram: async (kind) => ({ kind, found: false, signedIn: 'unknown' }),
    },
    emitter,
    () => settings,
    () => project,
  );
  const status = async (id: string) => (await service.sessions()).find((s) => s.id === id)?.status;
  let open = true;
  const close = async () => {
    if (open) await project.stop();
    open = false;
  };
  closing.push(close);
  return {
    service,
    project,
    root,
    settings,
    close,
    async say(id: string, text: string) {
      await service.send(id, { text });
      for (let now = await status(id); now === 'working' || now === 'starting'; now = await status(id)) {
        await new Promise((r) => setTimeout(r, 15));
      }
      return service.transcript(id);
    },
    until: async (id: string, wanted: string) => {
      let now: string | undefined;
      const timer = setInterval(() => void status(id).then((s) => (now = s)), 15);
      await until(() => now === wanted, 15_000).finally(() => clearInterval(timer));
    },
  };
}
const last = <T extends ChatItem['type']>(items: ChatItem[], type: T) =>
  items.findLast((i): i is Extract<ChatItem, { type: T }> => i.type === type);

describe.each(KINDS)('from message to screen: %s', { timeout: 30_000 }, (kind) => {
  const begin = async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'together '));
    await mkdir(path.join(home, 'shop/src'), { recursive: true });
    await mkdir(path.join(home, 'data'));
    await writeFile(path.join(home, 'shop/src/cart.ts'), 'export function total() {\n  return 1;\n}\n');
  };

  test('its note lands on the function it just wrote, in the turn that made it', async () => {
    await begin();
    const { service, project, say } = await app('nothing');
    const { id } = await service.start({ agentId: kind });
    const before = new Date().toISOString();
    const items = await say(id, 'note');
    const [note] = await project.notes.list();
    expect(note).toMatchObject({
      symbolId: 'src/discount.ts#discount',
      title: 'Ten percent, on purpose',
      author: { kind: 'agent', name: kind.toUpperCase(), sessionId: id },
      momentId: last(items, 'turn-end')?.momentId,
      state: 'fresh',
    });
    expect((note?.createdAt ?? '') >= before).toBe(true);
    const steps = items.filter((i) => i.type === 'tool');
    expect(steps).toMatchObject([
      { kind: 'edit', status: 'done', edits: [{ path: 'src/discount.ts', before: null }] },
      { kind: 'note', status: 'done', places: [{ path: 'src/discount.ts', line: 1 }] },
    ]);
    // What the tool answered is for the agent.
    expect(steps[1]?.output).toBeUndefined();
  });

  test('the rules on asking hold', async () => {
    await begin();
    const { service, settings, say, until, root } = await app('risky');
    const { id } = await service.start({ agentId: kind });
    const text = () => readFile(path.join(root, 'src/cart.ts'), 'utf8');
    // Changing a project file isn't risky, because the timeline has it.
    expect(last(await say(id, 'edit'), 'ask')).toBeUndefined();
    expect(await text()).not.toContain('return 1;');

    await writeFile(path.join(root, 'src/cart.ts'), 'export function total() {\n  return 1;\n}\n');
    settings.agents.ask = 'everything';
    await say(id, 'edit');
    await until(id, 'asking');
    const ask = last(await service.transcript(id), 'ask');
    const no = ask?.options.find((o) => o.meaning === 'deny');
    await service.answer(id, ask?.id ?? '', no?.id ?? '');
    await until(id, 'ready');
    expect(await text()).toContain('return 1;');

    settings.agents.ask = 'risky';
    await say(id, 'run');
    await until(id, 'asking');
    const run = last(await service.transcript(id), 'ask');
    expect(run?.always).toMatch(/^Run /);
    const always = run?.options.find((o) => o.meaning === 'always');
    await service.answer(id, run?.id ?? '', always?.id ?? '');
    await until(id, 'ready');
    // The same command again goes ahead now.
    const asks = (await say(id, 'run')).filter((i) => i.type === 'ask');
    expect(asks).toHaveLength(2);
    expect(await service.allowances()).toMatchObject([{ agentId: kind, label: run?.always }]);
  });

  test('a conversation goes on after the app was closed', async () => {
    await begin();
    const mode = kind === 'acp' ? 'loads' : '';
    const first = await app('nothing', mode);
    const { id } = await first.service.start({ agentId: kind });
    await first.say(id, 'hello');
    await first.close();

    const second = await app('nothing', mode);
    expect(await second.service.sessions()).toMatchObject([{ id, status: 'ready' }]);
    const items = await second.say(id, 'edit');
    expect(last(items, 'turn-end')).toMatchObject({ reason: 'done' });
    // The program still knew, so it wasn't told everything again.
    expect(items.filter((i) => i.type === 'you').every((i) => i.told === undefined)).toBe(true);
    expect(existsSync(path.join(second.root, 'src/cart.ts'))).toBe(true);
  });
});
