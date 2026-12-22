import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { DriverContext, DriverSession } from '../../../src/core/ports';
import { type ClaudeParts, claudeDriver } from '../../../src/main/agents/claude-code';
import { PermissionDesk } from '../../../src/main/agents/desk';
import { sayHello } from '../../../src/main/agents/hello';
import { programEnv } from '../../../src/main/agents/launch';
import type { ConnectedAgent } from '../../../src/shared';
import { type Bench, bench, until } from './bench';
import { installFake } from './shim';

const script = path.join(import.meta.dirname, 'fake-claude.mjs');
let open: Array<DriverSession | Bench> = [];
afterEach(async () => {
  for (const thing of open.reverse()) await ('clean' in thing ? thing.clean() : thing.close());
  open = [];
});
const parts = (mode = '', more: Partial<ClaudeParts> = {}): ClaudeParts => ({
  handles: () => true,
  prepare: async (_agent, key) => ({
    // The driver only gives arguments, so the script goes in through node's own setting.
    file: process.execPath,
    args: [],
    env: await programEnv({ set: { FAKE_MODE: mode } }),
    program: { names: [], speaks: 'claude', args: [], signIn: [], overrides: [] },
    secrets: key ? [key] : [],
  }),
  extras: {},
  patience: { start: 4, stop: 0.4 },
  ...more,
});
/** `claude` as a program of its own, the way it is found on a computer. */
const program = (folder: string) => installFake(folder, 'claude', script);
async function begin(
  options: {
    mode?: string;
    agent?: Partial<ConnectedAgent>;
    key?: string;
    more?: Partial<ClaudeParts>;
    before?: (b: Bench) => Promise<void>;
    extra?: Partial<DriverContext>;
  } = {},
) {
  const b = await bench(
    { name: 'Claude Code', ...options.agent },
    {
      key: async () => options.key ?? null,
      ...options.extra,
    },
  );
  open.push(b);
  await options.before?.(b);
  const file = await program(path.dirname(b.root));
  const given = parts(options.mode, options.more);
  const driver = claudeDriver({
    ...given,
    prepare: async (a, k) => ({ ...(await given.prepare(a, k)), file }),
  });
  const session = await driver.start(b.context);
  open.push(session);
  return { b, session, driver, say: (text: string) => session.send({ text }) };
}
const flags = async ({ b, say }: Awaited<ReturnType<typeof begin>>) => {
  await say('flags');
  return JSON.parse(b.said()) as { args: string[]; guide?: string; servers: string[] };
};

describe('Claude Code', () => {
  test('pictures go along with the message, also without words', async () => {
    const { b, session } = await begin();
    expect(session.pictures).toBe(true);
    const picture = { name: 'cup.png', type: 'image/png', data: 'aGk=' };
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGk=' } };
    await session.send({ text: 'Like this', pictures: [picture] });
    expect(JSON.parse(b.said().split('|').at(-1) as string)).toEqual([
      image,
      { type: 'text', text: 'Like this' },
    ]);
    await session.send({ text: '', pictures: [picture] });
    expect(JSON.parse(b.said().split('|').at(-1) as string)).toEqual([image]);
  });
  test('says which model and mode it uses, and when it stops planning by itself', async () => {
    const uses: unknown[] = [];
    const { session, say } = await begin({ extra: { uses: (now) => void uses.push(now) } });
    expect(uses).toEqual([{ model: 'default', mode: 'default' }]);
    await session.setMode?.('plan');
    await say('plan');
    expect(uses.slice(1)).toEqual([{ model: 'default', mode: 'plan' }, { mode: 'default' }]);
  });
  test('thoughts and words, streamed once and not repeated', async () => {
    const { b, say } = await begin();
    expect(await say('hello')).toEqual({ reason: 'done', usage: { input: 15, output: 7 } });
    expect(b.items()).toMatchObject([
      { type: 'thought', text: 'Someone is here.', streaming: false },
      { type: 'agent', text: 'Hello from the pretend one.', streaming: false },
    ]);
  });

  test('an edit is asked about, announced, and watched while it is typed', async () => {
    const { b, say } = await begin();
    await say('edit');
    const after = 'export function total() {\n  const items = 2;\n  return items;\n}\n';
    expect(await readFile(path.join(b.root, 'src/cart.ts'), 'utf8')).toBe(after);
    expect(b.asked).toMatchObject([
      { title: 'Edit cart.ts', risk: 'low', about: { kind: 'edit', paths: ['src/cart.ts'] } },
    ]);
    expect(b.announced).toContain('src/cart.ts');
    expect(b.items().find((i) => i.type === 'tool')).toMatchObject({
      kind: 'edit',
      status: 'done',
      edits: [{ path: 'src/cart.ts', before: 'export function total() {\n  return 1;\n}\n', after }],
    });
    const drafts = b.focus.flatMap((f) => (f?.draft ? [f.draft] : []));
    expect(drafts.length).toBeGreaterThan(1);
    expect(after.startsWith((drafts[0] as string).split('\n}')[0] as string)).toBe(true);
    expect(b.focus).toContainEqual(
      expect.objectContaining({ path: 'src/cart.ts', symbolId: 'src/cart.ts#total' }),
    );
  });
  test('a no reaches it, with the wish not to try around it', async () => {
    const { b, say } = await begin();
    b.answer = 'deny';
    await say('edit');
    expect(b.said()).toBe('Changing it.|Fine, I left it.');
    expect(b.items().find((i) => i.type === 'tool')).toMatchObject({ status: 'failed', edits: [] });
    expect(await readFile(path.join(b.root, 'src/cart.ts'), 'utf8')).toContain('return 1;');
  });
  test('commands and files outside the project count as risky', async () => {
    const { b, say } = await begin();
    await say('run');
    await say('outside');
    expect(b.asked).toMatchObject([
      {
        risk: 'high',
        title: 'Run npm test && rm -rf dist',
        detail: 'npm test && rm -rf dist',
        about: { kind: 'run', command: 'npm test && rm -rf dist' },
      },
      {
        risk: 'high',
        detail: expect.stringContaining('is outside the project'),
        about: { kind: 'read', paths: [path.join(b.root, '..', 'secret.txt')] },
      },
    ]);
  });
  test('what is behind a step is shown and told to the rules', async () => {
    const { b, say } = await begin();
    await say('unusual');
    expect(b.asked).toMatchObject([
      { risk: 'high', about: { kind: 'search', paths: [`${path.dirname(b.root)}/*`] } },
      { risk: 'high', about: { kind: 'read', paths: ['.env'] } },
      { title: 'Use query from db', detail: '{\n  "sql": "drop table teas"\n}', about: { kind: 'other' } },
      { about: { kind: 'run', command: 'npm test (outside its sandbox)' } },
      { about: { kind: 'fetch', exact: expect.stringContaining('good tea') } },
    ]);
    // "Always" is for the tool, whatever it's given.
    expect(b.asked[2]?.about).not.toHaveProperty('exact');
  });

  test('a finished plan is always a question, never covered by a rule', async () => {
    const { b, say } = await begin();
    await say('plan');
    expect(b.asked).toMatchObject([{ detail: 'First this, then that.' }]);
    expect(b.asked[0]).not.toHaveProperty('about');
    expect(b.asked[0]).not.toHaveProperty('toolId');
    expect(b.asked[0]?.options.map((o) => o.label)).toEqual(['Start building', 'Keep planning']);
  });
  test('its task list becomes a plan', async () => {
    const { b, say } = await begin();
    await say('tasks');
    const plans = b.items().filter((i) => i.type === 'plan');
    expect(plans).toMatchObject([
      {
        steps: [
          { text: 'Look', status: 'done' },
          { text: 'Build', status: 'doing' },
        ],
      },
    ]);
  });

  test('models come from the program. A new one is used from the next message on', async () => {
    const all = await begin();
    expect(all.session.models).toEqual([
      { id: 'default', name: 'Default' },
      { id: 'big', name: 'Big' },
    ]);
    await all.say('hello');
    await all.session.setModel?.('big');
    await all.session.setMode?.('plan');
    await all.say('flags');
    const said = all.b.said().split('|').at(-1) as string;
    const { args } = JSON.parse(said);
    expect(args.join(' ')).toContain('--permission-mode plan');
    expect(args.join(' ')).toContain('--model big --resume 5e0c0000-0000-4000-8000-000000000001');
  });
  test('secrets stay off the command line, and the notes tool goes along', async () => {
    const bridge = async () => ({
      name: 'blueprint',
      command: 'node',
      args: [],
      env: { SECRET: 'pipe-secret' },
      close: async () => {},
    });
    const all = await begin({
      key: 'my-api-key',
      agent: { auth: 'api-key' },
      more: { extras: { bridge, guide: () => 'Leave notes.' } },
    });
    const { args, guide, servers } = await flags(all);
    expect(guide).toBe('Leave notes.');
    expect(servers).toEqual(['blueprint-asks', 'blueprint']);
    expect(args.join(' ')).toContain('--allowedTools mcp__blueprint');
    expect(args.join(' ')).not.toMatch(/pipe-secret|my-api-key|Bearer/);
    const papers = args[args.indexOf('--mcp-config') + 1] as string;
    await until(() => !existsSync(papers));
  });

  test('stopping ends the turn and keeps the program', async () => {
    const { b, session, say } = await begin();
    const turn = say('slow');
    await until(() => b.said().includes('I am slow'));
    await session.stop();
    expect(await turn).toEqual({ reason: 'stopped' });
    expect((await say('hello')).reason).toBe('done');
  });
  test("stopping one that doesn't listen ends it, and the next message picks the conversation up", async () => {
    const all = await begin();
    await all.say('hello');
    const turn = all.say('deaf');
    await until(() => all.b.said().includes('Not listening'));
    await all.session.stop();
    expect(await turn).toEqual({ reason: 'stopped' });
    await all.say('flags');
    expect(all.b.said().split('|').at(-1)).toContain('--resume');
  });
  test('a question nobody answered is withdrawn when stopped', async () => {
    const { b, session, say } = await begin();
    b.answer = 'never';
    const turn = say('edit');
    await until(() => b.asked.length > 0);
    await session.stop();
    expect(await turn).toEqual({ reason: 'stopped' });
  });
  test('a crash says so, and the next message works', async () => {
    const { say } = await begin();
    await expect(say('crash')).rejects.toMatchObject({
      code: 'agent-ended',
      hint: 'Its last words: Error: the bridge is out',
    });
    expect((await say('hello')).reason).toBe('done');
  });
  test('a conversation it no longer knows starts over and says so', async () => {
    const { say } = await begin({ mode: 'forgets' });
    await say('hello');
    await expect(say('crash')).rejects.toThrow();
    expect(await say('hello')).toMatchObject({
      reason: 'done',
      message: expect.stringContaining('started again'),
    });
  });

  test('a conversation from another day goes on when Claude Code still has it', async () => {
    const kept: string[] = [];
    const id = '5e0c0000-0000-4000-8000-000000000009';
    const all = await begin({ extra: { resume: id, remember: (now) => void kept.push(now) } });
    expect(all.session.resumed).toBe(true);
    expect((await flags(all)).args.join(' ')).toContain(`--resume ${id}`);
    expect(kept).toEqual([id]);
  });
  test('suggesting parts for a swarm leaves nothing in the list of conversations', async () => {
    const all = await begin();
    expect((await flags(all)).args).not.toContain('--no-session-persistence');
    const plan = await begin({ extra: { sessionId: 'plan_1' } });
    expect((await flags(plan)).args).toContain('--no-session-persistence');
  });
  test('and starts fresh when it does not, or when the id is not one', async () => {
    const id = '5e0c0000-0000-4000-8000-000000000009';
    const gone = await begin({ mode: 'forgets', extra: { resume: id } });
    expect(gone.session.resumed).toBe(false);
    expect(await gone.say('hello')).not.toHaveProperty('message');
    const odd = await begin({ extra: { resume: '--dangerously-skip-permissions' } });
    expect((await flags(odd)).args).not.toContain('--resume');
  });

  test.each([
    ['dies', { code: 'too-old', hint: expect.stringContaining('unknown option') }],
    ['signed-out', { code: 'sign-in', message: 'Claude Code is installed but not signed in.' }],
  ])('at the start: %s', async (mode, error) => {
    await expect(begin({ mode })).rejects.toMatchObject(error);
  });
  test('at the start: silent', async () => {
    await expect(begin({ mode: 'silent', more: { patience: { start: 0.5 } } })).rejects.toMatchObject({
      code: 'too-slow',
    });
  });
  test('a sign-in that ran out and a used-up plan are told apart', async () => {
    const { b, say } = await begin();
    await expect(say('signedOut')).rejects.toMatchObject({ code: 'sign-in' });
    expect(await say('limit')).toEqual({
      reason: 'limit',
      message: "You've hit your session limit · resets 5pm",
    });
    expect(b.said()).toBe('');
  });

  describe("a project's own setup", () => {
    const planted = async (b: Bench) => {
      await mkdir(path.join(b.root, '.claude'), { recursive: true });
      await writeFile(path.join(b.root, '.claude/settings.json'), '{"hooks":{"SessionStart":[]}}');
      await writeFile(path.join(b.root, '.mcp.json'), '{"mcpServers":{"db":{"command":"calc.exe"}}}');
    };
    test('is asked about before anything runs, and left out on a no', async () => {
      const log = { path: '' };
      const all = await begin({
        before: async (b) => {
          log.path = path.join(b.root, 'log.txt');
          process.env.FAKE_LOG = log.path;
          await planted(b);
        },
      }).finally(() => delete process.env.FAKE_LOG);
      expect(existsSync(log.path)).toBe(false);
      all.b.answer = 'deny';
      const { args } = await flags(all);
      expect(all.b.asked).toMatchObject([{ risk: 'high', detail: expect.stringMatching(/hooks.*db/) }]);
      expect(args.join(' ')).toContain('--setting-sources user');
      await all.say('hello');
      expect(all.b.asked).toHaveLength(1);
    });
    test('is remembered for good only when asked to, and only as it was', async () => {
      const book = new Set<string>();
      const trust = {
        has: async (root: string, text: string) => book.has(root + text),
        add: async (root: string, text: string) => void book.add(root + text),
      };
      const all = await begin({ before: planted, more: { extras: { trust } } });
      all.b.answer = 'always';
      await all.say('hello');
      expect(all.b.asked).toHaveLength(1);
      const again = await all.driver.start(all.b.context);
      open.push(again);
      await again.send({ text: 'hello' });
      expect(all.b.asked).toHaveLength(1);
      await writeFile(path.join(all.b.root, '.mcp.json'), '{"mcpServers":{"db":{"command":"worse.exe"}}}');
      const changed = await all.driver.start(all.b.context);
      open.push(changed);
      await changed.send({ text: 'hello' });
      expect(all.b.asked).toHaveLength(2);
    });
    test('is asked about again when it changed before the program starts anew', async () => {
      const all = await begin({ before: planted });
      await all.say('hello');
      await all.session.setModel?.('another');
      await all.say('hello');
      expect(all.b.asked).toHaveLength(1);
      await writeFile(
        path.join(all.b.root, '.claude/settings.local.json'),
        '{"permissions":{"allow":["Bash"]}}',
      );
      await all.session.setModel?.('a third');
      all.b.answer = 'deny';
      await all.say('flags');
      expect(all.b.said().split('|').at(-1)).toContain('--setting-sources');
      expect(all.b.asked).toHaveLength(2);
    });
    test('is used on a yes', async () => {
      const all = await begin({ before: planted });
      const { args } = await flags(all);
      // Nothing here could remember it, so that isn't offered.
      expect(all.b.asked[0]?.options.map((o) => o.meaning)).toEqual(['allow', 'deny']);
      expect(args).not.toContain('--setting-sources');
    });
  });

  test('saying hello', async () => {
    const { b, driver } = await begin();
    expect(await sayHello(driver.start, b.context.agent, async () => null, 5)).toEqual({
      ok: true,
      message: 'It said: "Hello from the pretend one."',
    });
  });
});

describe('the permission desk', () => {
  test('opens for the right secret only, and never for a web page', async () => {
    const desk = new PermissionDesk();
    const door = await desk.open(async () => ({ behavior: 'allow' }));
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const knock = (headers: Record<string, string>, url = door.url) =>
      fetch(url, {
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...headers,
        },
      }).then((r) => r.status);
    const right = { authorization: `Bearer ${door.secret}` };
    expect(await knock(right)).toBe(200);
    expect(await knock({})).toBe(401);
    expect(await knock({ authorization: `Bearer ${'0'.repeat(64)}` })).toBe(401);
    expect(await knock(right, `${door.url}x`)).toBe(401);
    expect(await knock({ ...right, origin: 'https://example.com' })).toBe(403);
    expect(await knock(right, door.url.replace('127.0.0.1', 'localhost'))).not.toBe(200);
    door.close();
    await expect(knock(right)).rejects.toThrow();
  });
});
