import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { DriverContext, DriverSession } from '../../../src/core/ports';
import { type CodexParts, codexDriver, patched, plainCommand } from '../../../src/main/agents/codex';
import { sayHello } from '../../../src/main/agents/hello';
import { programEnv } from '../../../src/main/agents/launch';
import type { ConnectedAgent } from '../../../src/shared';
import { type Bench, bench, until } from './bench';

const script = path.join(import.meta.dirname, 'fake-codex.mjs');
let open: Array<DriverSession | Bench> = [];
afterEach(async () => {
  for (const thing of open.reverse()) await ('clean' in thing ? thing.clean() : thing.close());
  open = [];
});
const parts = (mode = '', more: Partial<CodexParts> = {}): CodexParts => ({
  handles: () => true,
  prepare: async () => ({
    file: process.execPath,
    args: [script, 'app-server'],
    env: await programEnv({ set: { FAKE_MODE: mode } }),
    program: { names: [], speaks: 'codex', args: [], signIn: [], overrides: [] },
    secrets: [],
  }),
  extras: {},
  patience: { start: 4, stop: 0.4 },
  ...more,
});
async function begin(
  options: {
    mode?: string;
    agent?: Partial<ConnectedAgent>;
    more?: Partial<CodexParts>;
    extra?: Partial<DriverContext>;
  } = {},
) {
  const b = await bench({ name: 'Codex', ...options.agent }, options.extra);
  open.push(b);
  const session = await codexDriver(parts(options.mode, options.more)).start(b.context);
  open.push(session);
  return { b, session, say: (text: string) => session.send({ text }) };
}

describe('Codex', () => {
  test('thoughts and words, streamed or whole, are said once', async () => {
    const { b, session, say } = await begin();
    expect(session.models).toEqual([{ id: 'a', name: 'Model A' }]);
    expect(await say('hello')).toEqual({ reason: 'done', usage: { input: 100, output: 5 } });
    await say('whole');
    expect(b.items()).toMatchObject([
      { type: 'thought', text: 'Polite today.', streaming: false },
      { type: 'agent', text: 'Hello.', streaming: false },
      { type: 'agent', text: 'All at once.', streaming: false },
    ]);
  });
  test('pictures go along with the message', async () => {
    const { b, session } = await begin();
    expect(session.pictures).toBe(true);
    await session.send({ text: 'what', pictures: [{ name: 'cup.png', type: 'image/png', data: 'aGk=' }] });
    expect(JSON.parse(b.said())).toEqual([{ type: 'image', url: 'data:image/png;base64,aGk=' }]);
  });
  test('an edit shows whole files, waits for a yes, and is announced as its own', async () => {
    const { b, say } = await begin();
    await say('edit');
    expect(b.asked).toMatchObject([
      {
        title: 'Edit cart.ts, new.ts',
        risk: 'low',
        about: { kind: 'edit', paths: ['src/cart.ts', 'new.ts'] },
      },
    ]);
    expect(b.announced).toEqual(expect.arrayContaining(['src/cart.ts', 'new.ts']));
    const [plan, step] = b.items();
    expect(plan).toMatchObject({ type: 'plan', steps: [{ text: 'Fix it', status: 'doing' }] });
    expect(step).toMatchObject({
      status: 'done',
      edits: [
        {
          path: 'src/cart.ts',
          before: expect.stringContaining('return 1'),
          after: 'export function total() {\n  return 2;\n}\n',
        },
        { path: 'new.ts', before: null, after: 'export const n = 1;\n' },
      ],
    });
    expect(b.focus).toContainEqual(expect.objectContaining({ doing: 'edit', path: 'new.ts' }));
  });
  test('a no changes nothing', async () => {
    const { b, say } = await begin();
    b.answer = 'deny';
    await say('edit');
    expect(b.said()).toBe('decline');
    expect(await readFile(path.join(b.root, 'src/cart.ts'), 'utf8')).toContain('return 1');
    expect(b.items().find((i) => i.type === 'tool')).toMatchObject({ status: 'failed', edits: [] });
  });
  test('commands lose their shell wrapping, and reading is shown as reading', async () => {
    const { b, say } = await begin();
    await say('run');
    await say('read');
    expect(b.asked).toMatchObject([
      {
        risk: 'high',
        title: 'Run echo "hi"',
        detail: 'echo "hi"\n\nTo greet',
        about: { kind: 'run', command: 'echo "hi"', paths: [] },
      },
    ]);
    expect(b.items()).toMatchObject([
      { kind: 'run', title: 'Run echo "hi"', output: 'hi\n', status: 'done' },
      { kind: 'read', title: 'Read cart.ts', places: [{ path: 'src/cart.ts' }] },
    ]);
  });
  test('files, places and hosts outside the project are named, so the rules can see them', async () => {
    const { b, say } = await begin();
    await say('outside');
    const secret = path.join(b.root, '..', 'secret.txt');
    const above = path.dirname(b.root);
    expect(b.asked).toMatchObject([
      { risk: 'high', about: { kind: 'edit', paths: [secret] } },
      { risk: 'high', about: { kind: 'run', command: 'ls', paths: [above] } },
      { risk: 'high', about: { kind: 'fetch', address: 'example.com' } },
    ]);
  });
  test('wanting more than it may is always a question of its own, whatever step it comes from', async () => {
    const { b, say } = await begin();
    await say('more');
    const [more, unnamed, elsewhere] = b.asked;
    // Without `toolId` and `about` the rules can't answer it for the person.
    expect(more).toMatchObject({ title: 'Do more than it normally may', risk: 'high' });
    expect(more).not.toHaveProperty('toolId');
    expect(more).not.toHaveProperty('about');
    expect(unnamed?.detail).toContain("didn't say which command");
    expect(unnamed?.options.map((o) => o.meaning)).toEqual(['allow', 'deny']);
    expect(elsewhere).toMatchObject({ detail: 'npm test\n\nIn src', about: { paths: ['src'] } });
  });
  test('questions we do not know are refused instead of left hanging', async () => {
    const { b, say } = await begin();
    await say('strange');
    expect(b.said()).toBe('-32601 -32601 decline');
  });
  test('the notes tool, the guide, the model and the mode arrive', async () => {
    const bridge = async () => ({
      name: 'blueprint',
      command: 'node',
      args: ['b'],
      env: { S: 'x' },
      close: async () => {},
    });
    const { b, session, say } = await begin({
      agent: { model: 'a' },
      more: { extras: { bridge, guide: () => 'Leave notes.' } },
    });
    await session.setMode?.('look');
    await say('settings');
    const { thread, turn } = JSON.parse(b.said());
    expect(thread).toMatchObject({
      cwd: b.root,
      approvalPolicy: 'untrusted',
      // Anything more would make Codex trust the project's own settings without asking the person.
      sandbox: 'read-only',
      developerInstructions: 'Leave notes.',
      config: { 'mcp_servers.blueprint': { command: 'node', args: ['b'], env: { S: 'x' } } },
    });
    expect(turn).toMatchObject({ model: 'a', sandboxPolicy: { type: 'readOnly' } });
  });

  test('stopping, politely and not', async () => {
    const { b, session, say } = await begin();
    const turn = say('slow');
    await until(() => b.said().includes('I am slow'));
    await session.stop();
    expect((await turn).reason).toBe('stopped');
    const second = say('deaf');
    await until(() => b.said().includes('Not listening'));
    await session.stop();
    expect((await second).reason).toBe('stopped');
    await say('settings');
    expect(JSON.parse(b.said().split('|').at(-1) as string).thread.resumed).toBe(true);
  });
  test('a crash says so, and starting over is admitted', async () => {
    const { say } = await begin({ mode: 'forgets' });
    await expect(say('crash')).rejects.toMatchObject({
      code: 'agent-ended',
      hint: 'Its last words: Error: lost the thread',
    });
    expect(await say('hello')).toMatchObject({
      reason: 'done',
      message: expect.stringContaining('started again'),
    });
  });
  test('a conversation from another day goes on, or starts fresh', async () => {
    const kept: string[] = [];
    const extra = { resume: 'thr_1', remember: (id: string) => void kept.push(id) };
    const one = await begin({ extra });
    expect(one.session.resumed).toBe(true);
    await one.say('hello');
    expect(kept).toEqual(['thr_1']);
    const other = await begin({ mode: 'forgets', extra });
    expect(other.session.resumed).toBe(false);
    expect(await other.say('hello')).not.toHaveProperty('message');
  });
  test('limits and sign-ins', async () => {
    const { say } = await begin();
    expect(await say('limit')).toMatchObject({ reason: 'limit', message: "You've hit your usage limit." });
    await expect(say('signedOut')).rejects.toMatchObject({ code: 'sign-in' });
    await expect(begin({ mode: 'signed-out' })).rejects.toMatchObject({ code: 'sign-in' });
  });
  test('saying hello', async () => {
    const b = await bench({ name: 'Codex' });
    open.push(b);
    const result = await sayHello(codexDriver(parts()).start, b.context.agent, async () => null, 5);
    expect(result).toEqual({ ok: true, message: 'It said: "Hello."' });
  });
});

test.each([
  [`/bin/bash -lc "npm test"`, 'npm test'],
  [`bash -lc 'echo '\\''a'\\'''`, "echo 'a'"],
  [
    `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command 'Get-ChildItem'`,
    'Get-ChildItem',
  ],
  ['npm run build', 'npm run build'],
  // As its newest version writes it on Windows.
  [`"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command 'cat src/cart.ts'`, 'cat src/cart.ts'],
  [
    `"C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -Command "Get-Content 'src\\\\my cart.ts'"`,
    "Get-Content 'src\\my cart.ts'",
  ],
  [
    `powershell.exe -Command '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-ChildItem'`,
    'Get-ChildItem',
  ],
  [`bash -lc 'echo it'"'"'s'`, "echo it's"],
  // Two things for the shell, so nothing is taken off.
  [`bash -lc 'cat a' 'b'`, `'cat a' 'b'`],
  ['"C:\\\\work\\\\kettle\\\\pwsh.exe" -Command ls', '"C:\\\\work\\\\kettle\\\\pwsh.exe" -Command ls'],
  ['"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command npm test', 'npm test'],
  // Not the system's shell, so the person sees all of it.
  ['./bash -lc "npm test"', './bash -lc "npm test"'],
  ['C:\\work\\kettle\\pwsh.exe -Command npm test', 'C:\\work\\kettle\\pwsh.exe -Command npm test'],
  ['/bin/../tmp/sh -c "npm test"', '/bin/../tmp/sh -c "npm test"'],
])('plain command: %s', (given, wanted) => expect(plainCommand(given)).toBe(wanted));

describe('diffs', () => {
  const diff = '@@ -1,2 +1,2 @@\n a\n-b\n+c\n';
  test('work before and after the change is on disk, and with Windows line breaks', () => {
    const wanted = { before: 'a\nb\n', after: 'a\nc\n' };
    expect(patched('a\nb\n', diff)).toEqual(wanted);
    expect(patched('a\nc\n', diff)).toEqual(wanted);
    expect(patched('a\r\nb\r\n', diff)).toEqual({ before: 'a\r\nb\r\n', after: 'a\r\nc\r\n' });
  });
  test('that make no sense change nothing', () => {
    expect(patched('x\n', 'nonsense')).toEqual({ before: 'x\n', after: 'x\n' });
  });
});
