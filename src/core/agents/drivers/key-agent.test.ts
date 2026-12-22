import { afterEach, describe, expect, it } from 'vitest';
import { FakeProvider } from '../../../../tests/node/fake-provider';
import { AppError, type ConnectedAgent } from '../../../shared';
import { type KeyAgentOptions, keyDriver } from './key-agent';
import { type Bench, bench } from './testing';

const FILES = {
  'src/cart.ts':
    "import { price } from './price';\n\nexport function total(items: string[]): number {\n  return items.reduce((sum, item) => sum + price(item), 0);\n}\n",
  'src/price.ts': 'export function price(item: string): number {\n  return item.length;\n}\n',
  '.env': 'TOKEN=very-secret-value\n',
  '.gitignore': 'dist\n',
  'dist/bundle.js': 'total total total',
};
const KEY = 'sk-test-0123456789abcdef';
const MODELS = {
  anthropic: [
    {
      id: 'big-9',
      display_name: 'Big 9',
      lifecycle: 'active',
      line: 'large',
      max_input_tokens: 1_000_000,
      max_tokens: 128_000,
    },
    {
      id: 'middle-9',
      display_name: 'Middle 9',
      lifecycle: 'active',
      line: 'sonnet',
      max_input_tokens: 1_000_000,
      max_tokens: 64_000,
      capabilities: { thinking: { types: { adaptive: { supported: true } } } },
    },
  ],
  openai: [
    { id: 'gpt-8-mini', created: 50 },
    { id: 'gpt-7', created: 30 },
    { id: 'gpt-8', created: 40 },
    { id: 'gpt-image-9', created: 60 },
  ],
  ollama: [{ id: 'llama9:8b' }, { id: 'somecoder:14b' }],
};
type Kind = 'anthropic' | 'openai' | 'ollama';

let provider: FakeProvider;
afterEach(() => provider?.stop());

async function setUp(
  kind: Kind,
  options: Parameters<typeof bench>[1] & {
    files?: Record<string, string>;
    driver?: Partial<KeyAgentOptions>;
  } = {},
) {
  provider = await new FakeProvider().start();
  provider.models = MODELS[kind];
  const agent: Partial<ConnectedAgent> = { provider: kind, ...options.agent };
  const waits: number[] = [];
  const driver = keyDriver({
    fetch: provider.fetch,
    wait: async (ms, signal) => {
      waits.push(ms);
      signal.throwIfAborted();
    },
    ...options.driver,
  });
  const desk = await bench(options.files ?? FILES, { ...options, agent });
  const session = await driver.start(desk.context);
  return { ...desk, driver, session, waits };
}
const everythingSaid = (b: Bench) => JSON.stringify([b.log, b.focus, b.asks]);

const NOTE = {
  name: 'leave_note',
  input: {
    path: 'src/cart.ts',
    function: 'count',
    kind: 'why',
    title: 'Counts lines, not items',
    body: 'So.',
  },
};
const EDIT = {
  name: 'edit_file',
  input: {
    path: 'src/cart.ts',
    old_text: 'export function total(',
    new_text:
      'export function count(items: string[]): number {\n  return items.length;\n}\n\nexport function total(',
  },
};

describe.each<Kind>(['anthropic', 'openai', 'ollama'])('a whole turn with %s', (kind) => {
  it('reads, edits, leaves a note and sums up', async () => {
    const t = await setUp(kind, { key: kind === 'ollama' ? null : KEY });
    const speak = kind === 'ollama' ? 'compatible' : kind;
    provider[speak](
      {
        thought: 'Let me look.',
        text: 'I will look at the cart first.',
        calls: [{ name: 'read_file', input: { path: 'src/cart.ts' } }],
        tokens: [1000, 50],
      },
      { calls: [EDIT, NOTE], tokens: [1200, 80] },
      { text: 'There is a `count` now.', tokens: [1300, 20] },
    );
    const result = await t.session.send({ text: 'Add a count' });
    expect(result).toMatchObject({ reason: 'done', usage: { output: 150 } });
    if (kind === 'ollama') expect(result.usage?.costUsd).toBeCloseTo(0.006);
    else expect(result.usage?.costUsd).toBeUndefined();

    expect(await t.read('src/cart.ts')).toContain('return items.length;\n}\n\nexport function total(');
    expect(t.words()).toBe('I will look at the cart first.\n\nThere is a `count` now.');
    expect(t.tools().map((i) => [i.title, i.status])).toEqual([
      ['Read cart.ts', 'done'],
      ['Edit cart.ts', 'done'],
      ['Leave a note on count', 'done'],
    ]);
    expect(t.tools()[1]?.edits).toEqual([
      { path: 'src/cart.ts', before: FILES['src/cart.ts'], after: await t.read('src/cart.ts') },
    ]);
    const [note] = await t.project.notes.list();
    expect(note).toMatchObject({ symbolId: 'src/cart.ts#count', title: 'Counts lines, not items' });

    // The second request carries the first answer exactly as it came, hidden reasoning included.
    const second = JSON.stringify(provider.asked[1]?.body);
    expect(second).toContain('3\\\\texport function total'.replace('\\\\t', '\\t'));
    if (kind === 'anthropic') {
      expect(provider.asked[1]?.body.messages[1].content[0]).toEqual({
        type: 'thinking',
        thinking: 'Let me look.',
        signature: 'signed-Let me look.',
      });
      expect(provider.asked[0]?.body).toMatchObject({ model: 'middle-9', thinking: { type: 'adaptive' } });
      expect(provider.asked[0]?.headers['x-api-key']).toBe(KEY);
    }
    if (kind === 'openai') {
      expect(second).toContain('secret-Let me look.');
      expect(provider.asked[0]?.body).toMatchObject({ model: 'gpt-8', store: false });
    }
    if (kind === 'ollama') {
      expect(provider.asked[0]?.body.model).toBe('somecoder:14b');
      expect(provider.asked[0]?.headers.authorization).toBeUndefined();
      expect(second).toContain('sig-0');
    }
    // Nothing but what it asked to read.
    expect(JSON.stringify(provider.asked.map((a) => a.body))).not.toContain('very-secret-value');
    expect(everythingSaid(t)).not.toContain(KEY);
  });

  it('shows the file while it is being written', async () => {
    const t = await setUp(kind);
    provider.pace = 14;
    provider[kind === 'ollama' ? 'compatible' : kind]({ calls: [EDIT] }, { text: 'Done.' }, {});
    await t.session.send({ text: 'Add a count' });
    const drafts = t.focus.flatMap((f) => (f?.draft !== undefined ? [f] : []));
    expect(drafts.length).toBeGreaterThan(3);
    for (const { draft, path } of drafts) {
      expect(path).toBe('src/cart.ts');
      expect(draft?.startsWith("import { price } from './price';")).toBe(true);
      expect(draft?.endsWith(FILES['src/cart.ts'].slice(-30))).toBe(true);
    }
    const lengths = drafts.map((d) => d.draft?.length ?? 0);
    expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
    expect(drafts.at(-1)?.symbolId).toBe('src/cart.ts#count');
    expect(t.focus.at(-1)).toBeNull();
  });

  it('gives broken arguments back instead of guessing', async () => {
    const t = await setUp(kind);
    provider[kind === 'ollama' ? 'compatible' : kind](
      { calls: [{ name: 'write_file', raw: '{"path":"src/new.ts","text":"export const a = "b"' }] },
      { calls: [{ name: 'write_file', raw: '{"path":"src/new.ts"}' }] },
      { calls: [{ name: 'make_coffee', input: {} }] },
      { text: 'I give up.' },
    );
    expect((await t.session.send({ text: 'Go' })).reason).toBe('done');
    expect(await t.read('src/new.ts')).toBeNull();
    const last = JSON.stringify(provider.asked[3]?.body);
    expect(last).toContain("weren't valid JSON");
    expect(last).toContain('`text` is missing');
    expect(last).toContain('no tool called make_coffee');
    expect(t.tools().every((i) => i.status === 'failed')).toBe(true);
  });

  it('says plainly when the provider declines', async () => {
    const t = await setUp(kind);
    provider[kind === 'ollama' ? 'compatible' : kind]({ refusal: 'Not this one.' }, { text: 'Hi.' });
    const result = await t.session.send({ text: 'Something odd' });
    expect(result.reason).toBe('refused');
    if (kind !== 'ollama') expect(result.message).toContain('Not this one.');
    // The conversation goes on after that.
    expect((await t.session.send({ text: 'Hello then' })).reason).toBe('done');
  });
});

describe('trouble', () => {
  it('waits when the provider is busy, and says so', async () => {
    const t = await setUp('anthropic');
    provider
      .error(
        429,
        { type: 'error', error: { type: 'rate_limit_error', message: 'Slow down' } },
        { 'retry-after': '12' },
      )
      .error(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })
      .anthropic({ text: 'Here I am.' });
    expect((await t.session.send({ text: 'Hi' })).reason).toBe('done');
    expect(t.waits[0]).toBe(12_000);
    expect(t.waits[1]).toBeGreaterThan(1000);
    expect(t.tools().map((i) => [i.title, i.status])).toEqual([
      ['Wait for Anthropic', 'done'],
      ['Wait for Anthropic', 'done'],
    ]);
    expect(t.tools()[0]?.output).toContain('Trying again in 12 seconds');
  });

  it('gives up on a long wait or an empty account, and never retries a bad key', async () => {
    const t = await setUp('openai');
    provider.error(429, { error: { code: 'rate_limit_exceeded', message: 'x' } }, { 'retry-after': '900' });
    expect(await t.session.send({ text: 'Hi' })).toMatchObject({
      reason: 'limit',
      message: expect.stringContaining('15 minutes'),
    });
    provider.error(429, {
      error: { code: 'credit_balance_exhausted', type: 'insufficient_quota', message: 'x' },
    });
    expect(await t.session.send({ text: 'Hi' })).toMatchObject({
      reason: 'limit',
      message: expect.stringContaining('no credit left'),
    });
    provider.error(401, { error: { message: `Incorrect API key provided: ${KEY}` } });
    const refused = await t.session.send({ text: 'Hi' });
    expect(refused).toMatchObject({
      reason: 'failed',
      message: expect.stringContaining("didn't accept the key"),
    });
    expect(t.waits).toEqual([]);
    provider.error(400, { error: { message: `Bad thing with ${KEY} in it` } });
    const odd = await t.session.send({ text: 'Hi' });
    expect(odd.message).toContain('Bad thing with [key] in it');
    expect(everythingSaid(t)).not.toContain(KEY);
  });

  it('starts an answer over when the connection breaks, without showing it twice', async () => {
    const t = await setUp('anthropic');
    provider
      .answer(async (response) => {
        const { anthropicEvents } = await import('../../../../tests/node/fake-provider');
        const events = anthropicEvents({ text: 'I will change the cart and then', calls: [EDIT] }).slice(
          0,
          12,
        );
        await provider.stream(response, events, false);
        response.destroy();
      })
      .anthropic({ text: 'I will look first.' });
    expect((await t.session.send({ text: 'Hi' })).reason).toBe('done');
    expect(t.words()).toBe('I will look first.');
    expect(await t.read('src/cart.ts')).toBe(FILES['src/cart.ts']);
  });

  it('drops hidden reasoning that is no longer valid and asks again', async () => {
    const t = await setUp('anthropic');
    provider
      .anthropic({ thought: 'Hm', calls: [{ name: 'list_files', input: {} }] })
      .error(400, {
        type: 'error',
        error: { type: 'invalid_request_error', message: 'Invalid `signature` in `thinking` block.' },
      })
      .anthropic({ text: 'Fine.' });
    expect((await t.session.send({ text: 'Hi' })).reason).toBe('done');
    expect(JSON.stringify(provider.asked[1]?.body)).toContain('signed-Hm');
    expect(JSON.stringify(provider.asked[2]?.body)).not.toContain('signed-Hm');
    expect(JSON.stringify(provider.asked[2]?.body)).toContain('src/price.ts');
  });

  it('never runs a tool from an answer that was cut off', async () => {
    const t = await setUp('anthropic');
    provider.anthropic(
      {
        calls: [{ name: 'write_file', input: { path: 'src/half.ts', text: 'export const half = 1;' } }],
        cut: true,
      },
      { text: 'Smaller, then.' },
    );
    expect((await t.session.send({ text: 'Hi' })).reason).toBe('done');
    expect(await t.read('src/half.ts')).toBeNull();
    expect(t.tools()[0]?.status).toBe('failed');
    expect(JSON.stringify(provider.asked[1]?.body)).toContain('cut off');
  });

  it('copes with an answer that has nothing in it', async () => {
    const t = await setUp('anthropic');
    provider.anthropic({ thought: 'Nothing to add.' }, { text: 'Hello.' });
    expect((await t.session.send({ text: 'Hi' })).reason).toBe('done');
    await t.session.send({ text: 'Are you there?' });
    for (const { content } of provider.asked[1]?.body.messages ?? [])
      expect(content.length).toBeGreaterThan(0);
    expect(t.words()).toBe('Hello.');
  });

  it('stops something that goes in circles', async () => {
    const t = await setUp('ollama');
    const again = { calls: [{ name: 'read_file', input: { path: 'src/nothing.ts' } }] };
    provider.compatible(again, again, again, again, again, again);
    const result = await t.session.send({ text: 'Hi' });
    expect(result).toMatchObject({ reason: 'failed', message: expect.stringContaining('same thing') });
    expect(provider.left).toBe(1);
  });

  it('says what to do when a local server is not running', async () => {
    const t = await setUp('ollama', {
      driver: { fetch: () => Promise.reject(new TypeError('fetch failed')) },
    });
    expect(await t.session.send({ text: 'Hi' })).toMatchObject({
      reason: 'failed',
      message: 'Nothing answers at localhost:11434. Start Ollama, then try again.',
    });
  });
});

describe('stopping', () => {
  it('ends quickly in the middle of an answer, and the next message works', async () => {
    const t = await setUp('anthropic');
    provider.pace = 20;
    provider.anthropic({ text: 'word '.repeat(400) });
    const turn = t.session.send({ text: 'Talk' });
    await new Promise((r) => setTimeout(r, 200));
    const from = Date.now();
    await t.session.stop();
    // The whole answer would take almost six seconds.
    expect(Date.now() - from).toBeLessThan(2000);
    expect((await turn).reason).toBe('stopped');
    expect(t.items().every((i) => i.type !== 'agent' || !i.streaming)).toBe(true);
    provider.pace = 0;
    provider.anthropic({ text: 'Yes?' });
    expect((await t.session.send({ text: 'Hello' })).reason).toBe('done');
  });

  it('ends while a question is open, and answers every call so the conversation stays whole', async () => {
    const t = await setUp('openai', { answer: () => new Promise<string>(() => {}) });
    provider.openai({ calls: [EDIT, NOTE] });
    const turn = t.session.send({ text: 'Go' });
    await expect.poll(() => t.asks.length).toBe(1);
    await t.session.stop();
    expect((await turn).reason).toBe('stopped');
    expect(await t.read('src/cart.ts')).toBe(FILES['src/cart.ts']);
    provider.openai({ text: 'Okay.' });
    await t.session.send({ text: 'Never mind' });
    const input: Array<{ type?: string }> = provider.asked[1]?.body.input ?? [];
    expect(input.filter((i) => i.type === 'function_call')).toHaveLength(2);
    expect(input.filter((i) => i.type === 'function_call_output')).toHaveLength(2);
  });

  it('stops a wait', async () => {
    const t = await setUp('anthropic', { driver: { wait: undefined } });
    provider.error(429, { error: { type: 'rate_limit_error', message: 'x' } }, { 'retry-after': '60' });
    const turn = t.session.send({ text: 'Go' });
    await expect.poll(() => t.tools().length).toBe(1);
    await t.session.stop();
    expect((await turn).reason).toBe('stopped');
  });
});

describe('staying inside the project', () => {
  it('refuses paths that lead out, and files that are not its business', async () => {
    const t = await setUp('anthropic', { root: 'C:\\code\\shop' });
    const tries = [
      '../outside.ts',
      'src/../../outside.ts',
      '..\\outside.ts',
      '/etc/passwd',
      'C:\\Windows\\win.ini',
      'C:outside.ts',
      '\\\\server\\share\\x.ts',
      'src/cart.ts:hidden',
      'nul',
      '.git/hooks/pre-commit',
      'GIT~1/hooks/pre-commit',
      '.GIT/config',
      'src/cart.ts.',
    ];
    provider.anthropic(
      { calls: tries.map((path) => ({ name: 'write_file', input: { path, text: 'x' } })) },
      { calls: [{ name: 'move_file', input: { from: 'src/cart.ts', to: '../cart.ts' } }] },
      { calls: [{ name: 'remove_file', input: { path: '../../x' } }] },
      { text: 'All refused.' },
    );
    const before = t.folder.paths();
    await t.session.send({ text: 'Go' });
    expect(t.folder.paths()).toEqual(before);
    expect(t.tools()).toHaveLength(tries.length + 2);
    expect(t.tools().every((i) => i.status === 'failed')).toBe(true);
    expect(t.asks).toEqual([]);
  });

  it('understands a full path inside the project, in any letter case', async () => {
    const t = await setUp('anthropic', { root: 'C:\\code\\shop' });
    provider.anthropic(
      { calls: [{ name: 'read_file', input: { path: 'c:\\Code\\Shop\\src\\price.ts' } }] },
      { text: 'Read.' },
    );
    await t.session.send({ text: 'Go' });
    expect(t.tools()[0]).toMatchObject({ status: 'done', places: [{ path: 'src/price.ts', line: 1 }] });
  });

  it('asks before it reads a file with keys in it, and never finds them by searching', async () => {
    const t = await setUp('anthropic', { answer: () => 'deny' });
    provider.anthropic(
      {
        calls: [
          { name: 'read_file', input: { path: '.env' } },
          { name: 'search', input: { text: 'very-secret' } },
          { name: 'search', input: { text: 'total' } },
        ],
      },
      { text: 'Okay.' },
    );
    await t.session.send({ text: 'Go' });
    expect(t.asks).toMatchObject([{ risk: 'high', about: { kind: 'read', paths: ['.env'] } }]);
    const sent = JSON.stringify(provider.asked[1]?.body);
    expect(sent).not.toContain('very-secret-value');
    expect(sent).toContain('src/cart.ts:3');
    // Built files are ignored by git, so they're not worth looking in.
    expect(sent).not.toContain('dist/bundle.js');
  });
});

describe('changing files', () => {
  it('only edits text that is there once, and never writes over what it has not read', async () => {
    const t = await setUp('anthropic', { notes: 'off' });
    const edit = (old_text: string, new_text = 'x') => ({
      name: 'edit_file',
      input: { path: 'src/cart.ts', old_text, new_text },
    });
    provider.anthropic(
      { calls: [edit('item'), edit('not there'), edit('3\texport function total'), edit('')] },
      { calls: [{ name: 'write_file', input: { path: 'src/cart.ts', text: 'gone' } }] },
      { text: 'Hm.' },
    );
    await t.session.send({ text: 'Go' });
    expect(await t.read('src/cart.ts')).toBe(FILES['src/cart.ts']);
    const sent = JSON.stringify(provider.asked[2]?.body);
    expect(sent).toContain('times, first on line 3');
    expect(sent).toContain('Read the file again');
    expect(sent).toContain('already exists. Read it first');
  });

  it('keeps Windows line ends and the mark at the start of a file', async () => {
    const t = await setUp('anthropic', {
      files: { 'a.ts': '\uFEFFconst a = 1;\r\nconst b = 2;\r\n' },
      notes: 'off',
    });
    provider.anthropic(
      {
        calls: [
          {
            name: 'edit_file',
            input: { path: 'a.ts', old_text: 'a = 1;\nconst b', new_text: 'a = 5;\nconst c = 3;\nconst b' },
          },
        ],
      },
      { text: 'Done.' },
    );
    await t.session.send({ text: 'Go' });
    expect(await t.read('a.ts')).toBe('\uFEFFconst a = 5;\r\nconst c = 3;\r\nconst b = 2;\r\n');
  });

  it('writes nothing when the file changed while the person was deciding', async () => {
    const t: Awaited<ReturnType<typeof setUp>> = await setUp('anthropic', {
      answer: async () => {
        await t.folder.write('src/cart.ts', new TextEncoder().encode('// mine now\n'));
        return 'allow';
      },
    });
    provider.anthropic({ calls: [EDIT] }, { text: 'Oh.' });
    await t.session.send({ text: 'Go' });
    expect(await t.read('src/cart.ts')).toBe('// mine now\n');
    expect(t.tools()[0]).toMatchObject({ status: 'failed', edits: [] });
  });

  it('takes no for an answer', async () => {
    const t = await setUp('anthropic', { answer: () => 'deny' });
    provider.anthropic(
      { calls: [EDIT, { name: 'remove_file', input: { path: 'src/price.ts' } }] },
      { text: 'Okay.' },
    );
    await t.session.send({ text: 'Go' });
    expect(await t.read('src/cart.ts')).toBe(FILES['src/cart.ts']);
    expect(await t.read('src/price.ts')).toBe(FILES['src/price.ts']);
    expect(t.asks.map((a) => a.risk)).toEqual(['low', 'high']);
  });

  it('reminds itself once about a function without a note, and keeps that to itself', async () => {
    const t = await setUp('anthropic');
    provider.anthropic({ calls: [EDIT] }, { text: 'All done.' }, { calls: [NOTE] }, { text: 'Note left.' });
    expect((await t.session.send({ text: 'Go' })).reason).toBe('done');
    expect(JSON.stringify(provider.asked[2]?.body)).toContain('count in src/cart.ts has no note yet');
    expect(t.words()).toBe('All done.');
    expect(await t.project.notes.list()).toHaveLength(1);
  });

  it('leaves notes alone when they are off', async () => {
    const t = await setUp('anthropic', { notes: 'off' });
    provider.anthropic({ calls: [EDIT] }, { text: 'All done.' });
    await t.session.send({ text: 'Go' });
    const names = provider.asked[0]?.body.tools.map((x: { name: string }) => x.name);
    expect(names).not.toContain('leave_note');
    expect(names).not.toContain('run_command');
    expect(provider.left).toBe(0);
  });
});

describe('commands', () => {
  const runner = (ran: string[]): KeyAgentOptions['runner'] => ({
    shell: 'sh',
    run: async (command, { onOutput }) => {
      ran.push(command);
      onOutput(`\u001b[31mfail\u001b[0m ${KEY}\r\n`);
      return { code: 1, timedOut: false };
    },
  });
  it('asks first, with the exact command, and hides the key in what comes back', async () => {
    const ran: string[] = [];
    const answers = ['deny', 'allow'];
    const t = await setUp('anthropic', {
      root: '/shop',
      driver: { runner: runner(ran) },
      answer: () => answers.shift() ?? 'deny',
    });
    const npm = { name: 'run_command', input: { command: 'npm test' } };
    provider.anthropic({ calls: [npm] }, { calls: [npm] }, { text: 'It fails.' });
    await t.session.send({ text: 'Go' });
    expect(t.asks[0]).toMatchObject({
      risk: 'high',
      detail: 'npm test',
      about: { kind: 'run', command: 'npm test' },
    });
    expect(ran).toEqual(['npm test']);
    const sent = JSON.stringify(provider.asked[2]?.body);
    expect(sent).toContain('It ended with code 1.\\nfail [key]');
    expect(sent).not.toContain(KEY);
    // The conversation is kept on disk, so it mustn't be in there either.
    expect(JSON.stringify(t.tools())).toContain('fail [key]');
    expect(JSON.stringify(t.tools())).not.toContain(KEY);
  });
});

describe('long conversations', () => {
  it.each([
    [40_000, 'Left out to make room'],
    [24_000, 'The steps before this were left out'],
  ])('forgets old steps, keeps what was asked, and stays within a room of %i', async (room, words) => {
    const big = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [`src/f${i}.ts`, `// file ${i}\n${'const x = 1;\n'.repeat(700)}`]),
    );
    const t = await setUp('anthropic', { files: big });
    provider.models = [{ id: 'narrow', display_name: 'Narrow', max_input_tokens: room, max_tokens: 4000 }];
    const session = await t.driver.start({ ...t.context, agent: { ...t.context.agent, id: 'other' } });
    provider.anthropic(
      ...Object.keys(big).map((path) => ({
        thought: `on ${path}`,
        calls: [{ name: 'read_file', input: { path } }],
      })),
      { text: 'Read them all.' },
    );
    expect((await session.send({ text: 'REMEMBER THE TASK' })).reason).toBe('done');
    for (const { body } of provider.asked) {
      const sent = JSON.stringify(body);
      expect(sent.length * 0.3).toBeLessThan(room);
      expect(sent).toContain('REMEMBER THE TASK');
      const { messages } = body as {
        messages: Array<{
          role: string;
          content: Array<{ type: string; id?: string; tool_use_id?: string }>;
        }>;
      };
      const blocks = messages.flatMap((m) => m.content);
      const used = blocks.filter((b) => b.type === 'tool_use').map((b) => b.id);
      expect(blocks.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id)).toEqual(used);
    }
    const trimmed = provider.asked.find((a) => JSON.stringify(a.body).includes(words));
    expect(trimmed).toBeDefined();
    // Reasoning from before a cut is not valid after it.
    expect(JSON.stringify(trimmed?.body)).not.toContain('signed-on src/f0.ts');
  });

  it('cuts short what a small model asked for all at once', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [`f${i}.txt`, `file ${i} file ${i}\n`.repeat(900)]),
    );
    const t = await setUp('ollama', { files });
    provider.compatible(
      { calls: Object.keys(files).map((path) => ({ name: 'read_file', input: { path } })) },
      { text: 'Too much for me.' },
    );
    expect((await t.session.send({ text: 'Read it all' })).reason).toBe('done');
    const sent = JSON.stringify(provider.asked[1]?.body);
    expect(sent.length * 0.3).toBeLessThan(24_000);
    for (let i = 0; i < 10; i++) expect(sent).toContain(`file ${i} file ${i}`);
    expect(sent).toContain('Ask for a smaller part');
  });

  it('believes the provider when it says the conversation is too long', async () => {
    const t = await setUp('ollama', { files: { 'a.txt': 'line\n'.repeat(4000) } });
    const read = { calls: [{ name: 'read_file', input: { path: 'a.txt' } }] };
    provider
      .compatible(read, read, read, read)
      .error(400, {
        error: { message: 'maximum context length is 8192 tokens', code: 'context_length_exceeded' },
      })
      .compatible({ text: 'Okay.' });
    expect((await t.session.send({ text: 'Go' })).reason).toBe('done');
    const size = (i: number) => JSON.stringify(provider.asked[i]?.body).length;
    expect(size(5)).toBeLessThan(size(4) * 0.8);
  });
});

describe('connecting', () => {
  it('checks by really saying hello', async () => {
    const t = await setUp('anthropic');
    provider.anthropic({ text: 'Hello' });
    const check = () => t.driver.check(t.context.agent, t.context.key);
    expect(await check()).toMatchObject({ ok: true, message: 'Anthropic answered. It will use Middle 9.' });
    provider.error(400, { error: { message: 'Your credit balance is too low' } });
    expect((await check()).ok).toBe(false);
    provider.listStatus = 401;
    const refused = await check();
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining("didn't accept the key") });
    expect(JSON.stringify(refused)).not.toContain(KEY);
  });

  it('lists models from the provider, newest first, without the ones that cannot talk', async () => {
    const t = await setUp('openai');
    const models = await t.driver.models?.(t.context.agent, t.context.key);
    expect(models?.map((m) => m.id)).toEqual(['gpt-8-mini', 'gpt-8', 'gpt-7']);
    expect(t.session.models?.length).toBe(3);
  });

  it('needs a key only where one is needed', async () => {
    const t = await setUp('openai', { key: null });
    const result = await t.session.send({ text: 'Hi' });
    expect(result).toMatchObject({
      reason: 'failed',
      message: expect.stringContaining('needs a key from OpenAI'),
    });
    expect(provider.asked).toEqual([]);
    expect(AppError).toBeDefined();
  });

  it('uses another model when the person picks one', async () => {
    const t = await setUp('anthropic');
    provider.anthropic({ thought: 'A', text: 'One.' }, { text: 'Two.' });
    await t.session.send({ text: 'Hi' });
    await t.session.setModel?.('big-9');
    await t.session.send({ text: 'Again' });
    expect(provider.asked.map((a) => a.body.model)).toEqual(['middle-9', 'big-9']);
    expect(provider.asked[1]?.body.thinking).toBeUndefined();
    expect(JSON.stringify(provider.asked[1]?.body)).not.toContain('signed-A');
  });
});
