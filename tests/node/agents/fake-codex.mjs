/** A pretend `codex app-server`, written from the protocol's published types. */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { DISCOUNT, leaveNote, NOTE, writeDiscount } from './leave-note.mjs';

const mode = process.env.FAKE_MODE ?? '';
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nextId = 100;
const waiting = new Map();
const call = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });
const threadId = 'thr_1';
const turnId = 'turn_1';
const tell = (method, params) => send({ method, params: { threadId, turnId, ...params } });
let thread = null;
let turn = null;
let interrupted = false;
let ready = false;

// In a swarm the message holds everyone's part. Only the own one counts.
const partOf = (text) => /^Your part: (.+)$/m.exec(text)?.[1] ?? text;
const scripts = {
  async hello() {
    tell('item/started', { item: { type: 'reasoning', id: 'r1', summary: [], content: [] } });
    tell('item/reasoning/summaryTextDelta', { itemId: 'r1', delta: 'Polite ', summaryIndex: 0 });
    tell('item/reasoning/summaryTextDelta', { itemId: 'r1', delta: 'today.', summaryIndex: 0 });
    tell('item/completed', {
      item: { type: 'reasoning', id: 'r1', summary: ['Polite today.'], content: [] },
    });
    tell('item/started', { item: { type: 'agentMessage', id: 'm1', text: '' } });
    for (const delta of ['Hel', 'lo.']) tell('item/agentMessage/delta', { itemId: 'm1', delta });
    tell('item/completed', { item: { type: 'agentMessage', id: 'm1', text: 'Hello.' } });
    tell('thread/tokenUsage/updated', {
      tokenUsage: { total: {}, last: { inputTokens: 100, outputTokens: 5 } },
    });
  },
  async whole() {
    tell('item/completed', { item: { type: 'agentMessage', id: 'm2', text: 'All at once.' } });
  },
  async edit() {
    const file = path.join(thread.cwd, 'src', 'cart.ts');
    tell('turn/plan/updated', { explanation: null, plan: [{ step: 'Fix it', status: 'inProgress' }] });
    const changes = [
      {
        path: file,
        kind: { type: 'update', move_path: null },
        diff: '@@ -1,3 +1,3 @@\n export function total() {\n-  return 1;\n+  return 2;\n }\n',
      },
      { path: path.join(thread.cwd, 'new.ts'), kind: { type: 'add' }, diff: 'export const n = 1;\n' },
    ];
    tell('item/started', { item: { type: 'fileChange', id: 'f1', changes, status: 'inProgress' } });
    const { decision } = await call('item/fileChange/requestApproval', {
      threadId,
      turnId,
      itemId: 'f1',
      startedAtMs: 0,
    });
    const yes = decision.startsWith('accept');
    if (yes) {
      writeFileSync(file, readFileSync(file, 'utf8').replace('return 1', 'return 2'));
      writeFileSync(changes[1].path, changes[1].diff);
    }
    tell('item/completed', {
      item: { type: 'fileChange', id: 'f1', changes, status: yes ? 'completed' : 'declined' },
    });
    tell('item/completed', { item: { type: 'agentMessage', id: 'm3', text: decision } });
  },
  /** Says what came with the message. */
  async what() {
    const text = JSON.stringify(turn.input.slice(0, -1));
    tell('item/completed', { item: { type: 'agentMessage', id: 'w1', text } });
  },
  async run() {
    const item = {
      type: 'commandExecution',
      id: 'c1',
      command: `/bin/bash -lc "echo \\"hi\\""`,
      cwd: thread.cwd,
      commandActions: [{ type: 'unknown', command: 'echo "hi"' }],
      aggregatedOutput: null,
      status: 'inProgress',
    };
    tell('item/started', { item });
    const { decision } = await call('item/commandExecution/requestApproval', {
      threadId,
      turnId,
      itemId: 'c1',
      command: item.command,
      cwd: thread.cwd,
      reason: 'To greet',
    });
    if (decision.startsWith('accept')) {
      tell('item/commandExecution/outputDelta', { itemId: 'c1', delta: 'hi\n' });
      tell('item/completed', {
        item: { ...item, status: 'completed', aggregatedOutput: 'hi\n', exitCode: 0 },
      });
    } else tell('item/completed', { item: { ...item, status: 'declined' } });
  },
  async note() {
    const file = path.join(thread.cwd, 'src', 'discount.ts');
    const changes = [{ path: file, kind: { type: 'add' }, diff: DISCOUNT }];
    tell('item/started', { item: { type: 'fileChange', id: 'f3', changes, status: 'inProgress' } });
    writeDiscount(thread.cwd);
    tell('item/completed', { item: { type: 'fileChange', id: 'f3', changes, status: 'completed' } });
    const use = { type: 'mcpToolCall', id: 'n1', server: 'blueprint', tool: 'leave_note', arguments: NOTE };
    tell('item/started', { item: { ...use, status: 'inProgress', result: null, error: null } });
    const { text, failed } = await leaveNote(thread.config['mcp_servers.blueprint']);
    const result = { content: [{ type: 'text', text }] };
    tell('item/completed', { item: { ...use, status: failed ? 'failed' : 'completed', result } });
    tell('item/completed', { item: { type: 'agentMessage', id: 'm8', text } });
  },
  async outside() {
    const secret = path.join(thread.cwd, '..', 'secret.txt');
    const changes = [{ path: secret, kind: { type: 'update', move_path: null }, diff: '' }];
    tell('item/started', { item: { type: 'fileChange', id: 'f2', changes, status: 'inProgress' } });
    await call('item/fileChange/requestApproval', { threadId, turnId, itemId: 'f2' });
    const ask = { threadId, turnId, itemId: 'c3', command: 'ls', cwd: path.dirname(thread.cwd) };
    await call('item/commandExecution/requestApproval', ask);
    await call('item/commandExecution/requestApproval', {
      ...ask,
      cwd: thread.cwd,
      networkApprovalContext: { host: 'example.com', protocol: 'https' },
    });
  },
  async more() {
    const read = {
      type: 'read',
      command: 'cat',
      name: 'cart.ts',
      path: path.join(thread.cwd, 'src/cart.ts'),
    };
    const item = { type: 'commandExecution', id: 'c4', command: 'cat src/cart.ts', commandActions: [read] };
    tell('item/started', { item: { ...item, status: 'inProgress' } });
    const ask = { threadId, turnId, itemId: 'c4' };
    const permissions = { network: { enabled: true }, fileSystem: { write: ['/'] } };
    await call('item/permissions/requestApproval', { ...ask, permissions });
    await call('item/commandExecution/requestApproval', { ...ask, cwd: thread.cwd });
    const cwd = path.join(thread.cwd, 'src');
    await call('item/commandExecution/requestApproval', { ...ask, command: 'npm test', cwd });
  },
  async read() {
    const file = path.join(thread.cwd, 'src', 'cart.ts');
    const item = {
      type: 'commandExecution',
      id: 'c2',
      command: `cat ${file}`,
      commandActions: [{ type: 'read', command: 'cat', name: 'cart.ts', path: file }],
    };
    tell('item/started', { item: { ...item, status: 'inProgress' } });
    tell('item/completed', { item: { ...item, status: 'completed', aggregatedOutput: 'x', exitCode: 0 } });
  },
  async strange() {
    const answers = [];
    for (const method of ['item/tool/requestUserInput', 'attestation/generate']) {
      answers.push((await call(method, { threadId, turnId, itemId: 'x' })).error?.code);
    }
    answers.push(
      (
        await call('mcpServer/elicitation/request', {
          threadId,
          serverName: 's',
          mode: 'form',
          message: 'Your password?',
        })
      ).action,
    );
    tell('item/completed', { item: { type: 'agentMessage', id: 'm4', text: answers.join(' ') } });
  },
  async slow() {
    tell('item/agentMessage/delta', { itemId: 'm5', delta: 'I am slow' });
    while (!interrupted) await sleep(10);
    return { status: 'interrupted' };
  },
  async deaf() {
    tell('item/agentMessage/delta', { itemId: 'm6', delta: 'Not listening' });
    await new Promise(() => {});
  },
  async crash() {
    process.stderr.write('Error: lost the thread\n');
    process.exit(3);
  },
  async limit() {
    return {
      status: 'failed',
      error: { message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' },
    };
  },
  async signedOut() {
    return { status: 'failed', error: { message: 'unauthorized', codexErrorInfo: 'unauthorized' } };
  },
  async settings() {
    tell('item/completed', {
      item: { type: 'agentMessage', id: 'm7', text: JSON.stringify({ thread, turn }) },
    });
  },
};

const handlers = {
  initialize: () => ({ userAgent: 'fake', codexHome: '/x', platformFamily: 'unix', platformOs: 'linux' }),
  'account/read': () => ({
    account: mode === 'signed-out' ? null : { type: 'chatgpt', email: null },
    requiresOpenaiAuth: true,
  }),
  'model/list': () => ({
    data: [
      { id: 'a', model: 'a', displayName: 'Model A', hidden: false },
      { id: 'z', model: 'z', displayName: 'Old', hidden: true },
    ],
    nextCursor: null,
  }),
  'thread/start': (params) => {
    thread = params;
    return { thread: { id: threadId }, model: 'a' };
  },
  'thread/resume': (params) => {
    if (mode === 'forgets') throw { code: -32600, message: 'thread not found' };
    thread = { ...params, resumed: true };
    return { thread: { id: threadId } };
  },
  'turn/interrupt': () => {
    interrupted = true;
    return {};
  },
};

if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${process.argv.slice(2)}\n`);
readline
  .createInterface({ input: process.stdin })
  .on('line', async (line) => {
    const message = JSON.parse(line);
    if (!message.method) {
      waiting.get(message.id)?.(message.error ? { error: message.error } : message.result);
      return;
    }
    if (message.method === 'initialized') {
      ready = true;
      return;
    }
    if (message.method === 'turn/start') {
      turn = message.params;
      interrupted = false;
      send({ id: message.id, result: { turn: { id: turnId, status: 'inProgress' } } });
      tell('turn/started', { turn: { id: turnId } });
      const text = partOf(message.params.input.at(-1).text);
      const end = (await (scripts[text] ?? scripts.hello)()) ?? { status: 'completed' };
      tell('turn/completed', { turn: { id: turnId, items: [], error: null, ...end } });
      return;
    }
    try {
      if (!ready && message.method !== 'initialize') throw { code: -32002, message: 'Not initialized' };
      send({ id: message.id, result: handlers[message.method](message.params) });
    } catch (error) {
      send({ id: message.id, error });
    }
  })
  .on('close', () => process.exit(0));
