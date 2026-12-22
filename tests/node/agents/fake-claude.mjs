/**
 * A pretend `claude` for tests: the documented flags, JSON lines both ways, and permission questions
 * through the MCP tool it's given. The shapes were copied from what version 2.1.355 really prints.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { DISCOUNT, leaveNote, NOTE, writeDiscount } from './leave-note.mjs';

const mode = process.env.FAKE_MODE ?? '';
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${JSON.stringify(args)}\n`);
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const session_id = flag('--resume') ?? '5e0c0000-0000-4000-8000-000000000001';
const common = { session_id, parent_tool_use_id: null };

// The commands around it, for tests that find and connect it like a person would.
const signedIn = process.env.FAKE_SIGNED_IN;
if (args[0] === '--version') {
  console.log('2.1.355 (Claude Code)');
  process.exit(0);
}
if (args[0] === 'auth') {
  if (args[1] === 'login') writeFileSync(signedIn, 'yes');
  const yes = !signedIn || existsSync(signedIn);
  console.log(JSON.stringify({ loggedIn: yes, authMethod: yes ? 'claude.ai' : 'none' }));
  process.exit(yes ? 0 : 1);
}

if (mode === 'dies') {
  process.stderr.write("error: unknown option '--include-partial-messages'\n");
  process.exit(1);
}
if (flag('--resume') === undefined && mode === 'forgets') process.env.FAKE_FRESH = '1';
if (flag('--resume') && mode === 'forgets') {
  const text = `No conversation found with session ID: ${session_id}`;
  send({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    num_turns: 0,
    session_id,
    errors: [text],
    startup_failure_reason: 'resume_target_not_found',
  });
  process.exit(1);
}

// Read while starting, like the real one. The app removes these files soon after.
const config = JSON.parse(readFileSync(flag('--mcp-config'), 'utf8'));
const guideFile = flag('--append-system-prompt-file');
const guide = guideFile && readFileSync(guideFile, 'utf8');
const [, server, tool] = flag('--permission-prompt-tool').split('__');
async function mayI(tool_name, input, tool_use_id) {
  const { url, headers } = config.mcpServers[server];
  const client = new Client({ name: 'fake-claude', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  const result = await client.callTool(
    { name: tool, arguments: { tool_name, input, tool_use_id } },
    undefined,
    { timeout: 60_000 },
  );
  await client.close();
  return JSON.parse(result.content[0].text);
}

let turn = 0;
let interrupted = false;
const stream = (event) => send({ type: 'stream_event', event, ...common });
async function answer(blocks, stop_reason) {
  const id = `msg_${++turn}`;
  stream({ type: 'message_start', message: { id, content: [] } });
  for (const [index, block] of blocks.entries()) {
    if (block.type === 'text' || block.type === 'thinking') {
      stream({ type: 'content_block_start', index, content_block: { type: block.type, [block.type]: '' } });
      const text = block[block.type];
      for (let i = 0; i < text.length; i += 7) {
        stream({
          type: 'content_block_delta',
          index,
          delta: { type: `${block.type}_delta`, [block.type]: text.slice(i, i + 7) },
        });
      }
    } else {
      stream({ type: 'content_block_start', index, content_block: { ...block, input: {} } });
      const json = JSON.stringify(block.input);
      for (let i = 0; i < json.length; i += 9) {
        stream({
          type: 'content_block_delta',
          index,
          delta: { type: 'input_json_delta', partial_json: json.slice(i, i + 9) },
        });
        await sleep(10);
      }
    }
    send({ type: 'assistant', message: { id, role: 'assistant', content: [block] }, ...common });
    stream({ type: 'content_block_stop', index });
  }
  stream({ type: 'message_delta', delta: { stop_reason } });
  stream({ type: 'message_stop' });
}
const back = (tool_use_id, content, is_error) =>
  send({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id, content, is_error }] },
    ...common,
  });
const result = (more = {}) =>
  send({
    duration_ms: 1,
    session_id,
    total_cost_usd: 0.01 * turn,
    stop_reason: 'end_turn',
    terminal_reason: 'completed',
    usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 },
    num_turns: turn,
    is_error: false,
    subtype: 'success',
    result: 'ok',
    type: 'result',
    ...more,
  });

// In a swarm the message holds everyone's part. Only the own one counts.
const partOf = (text) => /^Your part: (.+)$/m.exec(text)?.[1] ?? text;
const scripts = {
  async hello() {
    await answer(
      [
        { type: 'thinking', thinking: 'Someone is here.' },
        { type: 'text', text: 'Hello from the pretend one.' },
      ],
      'end_turn',
    );
  },
  async edit() {
    const file_path = path.join(process.cwd(), 'src', 'cart.ts');
    const input = { file_path, old_string: '  return 1;', new_string: '  const items = 2;\n  return items;' };
    const id = 'toolu_1';
    await answer(
      [
        { type: 'text', text: 'Changing it.' },
        { type: 'tool_use', id, name: 'Edit', input },
      ],
      'tool_use',
    );
    const decision = await mayI('Edit', input, id);
    if (decision.behavior === 'allow') {
      writeFileSync(file_path, readFileSync(file_path, 'utf8').replace(input.old_string, input.new_string));
      back(id, `The file ${file_path} has been updated.`);
    } else back(id, decision.message, true);
    await answer(
      [{ type: 'text', text: decision.behavior === 'allow' ? 'Done.' : 'Fine, I left it.' }],
      'end_turn',
    );
  },
  async note() {
    const file_path = path.join(process.cwd(), 'src', 'discount.ts');
    const input = { file_path, content: DISCOUNT };
    await answer([{ type: 'tool_use', id: 'toolu_5', name: 'Write', input }], 'tool_use');
    if ((await mayI('Write', input, 'toolu_5')).behavior !== 'allow') return;
    writeDiscount(process.cwd());
    back('toolu_5', 'Written.');
    await answer(
      [{ type: 'tool_use', id: 'toolu_6', name: 'mcp__blueprint__leave_note', input: NOTE }],
      'tool_use',
    );
    const { text, failed } = await leaveNote(config.mcpServers.blueprint);
    back('toolu_6', [{ type: 'text', text }], failed);
    await answer([{ type: 'text', text }], 'end_turn');
  },
  /** What tests/e2e/building.test.ts asks for: writes a function, leaves a note, says so. */
  async 'Add a total to the cart'() {
    const file_path = path.join(process.cwd(), 'src', 'cart.ts');
    const old_string = '// The total goes here.\n';
    const new_string = `export function total(items: Item[]): number {
  let sum = 0;
  for (const item of items) {
    sum += priceOf(item);
  }
  return sum;
}
`;
    const input = { file_path, old_string, new_string };
    await answer(
      [
        { type: 'text', text: 'The cart knows its prices already, so I only add them up.' },
        { type: 'tool_use', id: 'toolu_5', name: 'Edit', input },
      ],
      'tool_use',
    );
    const decision = await mayI('Edit', input, 'toolu_5');
    if (decision.behavior !== 'allow') {
      back('toolu_5', decision.message, true);
      return answer([{ type: 'text', text: 'Fine, I left it.' }], 'end_turn');
    }
    writeFileSync(file_path, readFileSync(file_path, 'utf8').replace(old_string, new_string));
    back('toolu_5', `The file ${file_path} has been updated.`);
    const [name, notes] = Object.entries(config.mcpServers).find(([, one]) => one.type === 'stdio');
    const note = {
      path: 'src/cart.ts',
      function: 'total',
      kind: 'why',
      title: 'Prices are added up in cents',
      body: 'Euros with decimals lose a cent now and then. `priceOf` gives whole cents, so this stays exact.',
    };
    await answer(
      [{ type: 'tool_use', id: 'toolu_6', name: `mcp__${name}__leave_note`, input: note }],
      'tool_use',
    );
    const client = new Client({ name: 'fake-claude', version: '1' });
    await client.connect(new StdioClientTransport({ ...notes, stderr: 'ignore' }));
    const left = await client.callTool({ name: 'leave_note', arguments: note });
    await client.close();
    back('toolu_6', left.content, left.isError);
    await answer([{ type: 'text', text: 'The cart has a `total` now.' }], 'end_turn');
  },
  async run() {
    const input = { command: 'npm test && rm -rf dist', description: 'Test' };
    await answer([{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input }], 'tool_use');
    const decision = await mayI('Bash', input, 'toolu_2');
    back('toolu_2', [{ type: 'text', text: decision.behavior }], decision.behavior !== 'allow');
    await answer([{ type: 'text', text: decision.behavior }], 'end_turn');
  },
  async outside() {
    const decision = await mayI(
      'Read',
      { file_path: path.join(process.cwd(), '..', 'secret.txt') },
      'toolu_3',
    );
    await answer([{ type: 'text', text: decision.behavior }], 'end_turn');
  },
  async unusual() {
    await mayI('Glob', { pattern: `${path.dirname(process.cwd())}/**/*.pem` }, 'u1');
    await mayI('Read', { file_path: path.join(process.cwd(), '.env') }, 'u2');
    await mayI('mcp__db__query', { sql: 'drop table teas' }, 'u3');
    await mayI('Bash', { command: 'npm test', dangerouslyDisableSandbox: true }, 'u4');
    const query = `how to brew ${'very '.repeat(20)}good tea`;
    await mayI('WebSearch', { query }, 'u5');
    await answer([{ type: 'text', text: 'asked' }], 'end_turn');
  },
  async plan() {
    const { behavior } = await mayI('ExitPlanMode', { plan: 'First this, then that.' }, 'toolu_4');
    // Like the real one, it goes back to asking for each step.
    const permissionMode = behavior === 'allow' ? 'default' : 'plan';
    send({ type: 'system', subtype: 'status', status: null, permissionMode, ...common });
    await answer([{ type: 'text', text: behavior }], 'end_turn');
  },
  async tasks() {
    const use = async (id, name, input, content) => {
      await answer([{ type: 'tool_use', id, name, input }], 'tool_use');
      back(id, content);
    };
    await use('t1', 'TaskCreate', { subject: 'Look', description: '' }, 'Task #1 created successfully: Look');
    await use(
      't2',
      'TaskCreate',
      { subject: 'Build', description: '' },
      'Task #2 created successfully: Build',
    );
    await use('t3', 'TaskUpdate', { taskId: '1', status: 'completed' }, 'Updated task #1 status');
    await use('t4', 'TaskUpdate', { taskId: '2', status: 'in_progress' }, 'Updated task #2 status');
  },
  async slow() {
    await answer([{ type: 'text', text: 'I am slow' }], null);
    while (!interrupted) await sleep(10);
    result({
      subtype: 'error_during_execution',
      is_error: true,
      terminal_reason: 'aborted_streaming',
      errors: ['[ede_diagnostic]'],
    });
    return true;
  },
  async deaf() {
    await answer([{ type: 'text', text: 'Not listening' }], null);
    await new Promise(() => {});
  },
  async crash() {
    process.stderr.write('Error: the bridge is out\n');
    process.exit(9);
  },
  async flags() {
    const text = JSON.stringify({
      args,
      guide,
      servers: Object.keys(config.mcpServers),
    });
    await answer([{ type: 'text', text }], 'end_turn');
  },
  async signedOut() {
    send({
      type: 'assistant',
      error: 'authentication_failed',
      message: {
        id: 'x',
        model: '<synthetic>',
        content: [{ type: 'text', text: 'Not logged in · Please run /login' }],
      },
      ...common,
    });
    result({ is_error: true, result: 'Not logged in · Please run /login', terminal_reason: 'api_error' });
    return true;
  },
  async limit() {
    send({
      type: 'assistant',
      error: 'rate_limit',
      message: { id: 'x', content: [{ type: 'text', text: "You've hit your session limit · resets 5pm" }] },
      ...common,
    });
    result({ is_error: true, result: "You've hit your session limit · resets 5pm" });
    return true;
  },
};

readline
  .createInterface({ input: process.stdin })
  .on('line', async (line) => {
    const message = JSON.parse(line);
    if (message.type === 'control_request') {
      const { subtype } = message.request;
      if (subtype === 'initialize' && mode === 'silent') return;
      if (subtype === 'interrupt') interrupted = true;
      const response =
        subtype === 'initialize'
          ? {
              models: [
                { value: 'default', displayName: 'Default', supportsAutoMode: true },
                { value: 'big', displayName: 'Big' },
              ],
              account: {
                apiProvider: 'firstParty',
                tokenSource: mode === 'signed-out' ? 'none' : 'claude.ai',
              },
            }
          : {};
      send({
        type: 'control_response',
        response: { subtype: 'success', request_id: message.request_id, response },
      });
      return;
    }
    interrupted = false;
    process.stdout.write('A line that is not JSON\n');
    send({ type: 'system', subtype: 'init', capabilities: ['interrupt_receipt_v1'], ...common });
    const { content } = message.message;
    if (content.some((c) => c.type === 'image')) {
      await answer([{ type: 'text', text: JSON.stringify(content) }], 'end_turn');
      return result();
    }
    const text = partOf(content.at(-1).text);
    if (!(await (scripts[text] ?? scripts.hello)())) result();
  })
  .on('close', () => process.exit(0));
