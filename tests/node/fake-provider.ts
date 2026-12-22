/** A pretend provider on this computer, for tests. It speaks all three dialects. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Fetch } from '../../src/core/agents/drivers/key/http';

export interface Asked {
  url: string;
  headers: IncomingMessage['headers'];
  // biome-ignore lint/suspicious/noExplicitAny: tests look into whatever was sent.
  body: any;
}
export type Answer = (response: ServerResponse, asked: Asked) => void | Promise<void>;

/** What a pretend model says in one answer. */
export interface Says {
  thought?: string;
  text?: string;
  calls?: Array<{ name: string; input?: unknown; raw?: string }>;
  refusal?: string;
  /** Cut off for being too long. */
  cut?: boolean;
  tokens?: [number, number];
}

const pieces = (text: string, size = 7) => text.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) ?? [''];
let calls = 0;

export class FakeProvider {
  asked: Asked[] = [];
  private answers: Answer[] = [];
  private server = createServer((request, response) => {
    let text = '';
    request.on('data', (d) => {
      text += d;
    });
    request.on('end', () => {
      const asked = {
        url: request.url ?? '',
        headers: request.headers,
        body: text ? JSON.parse(text) : null,
      };
      if (request.method === 'GET') return this.list(response, asked);
      this.asked.push(asked);
      const answer = this.answers.shift();
      if (!answer) {
        response.writeHead(500).end('{"error":{"message":"the test has no more answers"}}');
        return;
      }
      void answer(response, asked);
    });
  });
  base = '';
  models: Array<Record<string, unknown>> = [];
  listStatus = 200;
  /** Milliseconds between pieces. */
  pace = 0;

  async start() {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  async stop() {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }
  /** Sends requests for the real addresses here, and refuses every other address. */
  fetch: Fetch = (url, init) => {
    const { origin, pathname, search } = new URL(url);
    const known = [
      'https://api.anthropic.com',
      'https://api.openai.com',
      'https://openrouter.ai',
      'https://generativelanguage.googleapis.com',
      'http://localhost:11434',
    ];
    if (!known.includes(origin)) return Promise.reject(new TypeError(`Unexpected address ${url}`));
    return fetch(this.base + pathname + search, init);
  };

  private list(response: ServerResponse, _asked: Asked) {
    response.writeHead(this.listStatus, { 'content-type': 'application/json' });
    response.end(
      this.listStatus === 200
        ? JSON.stringify({ data: this.models, has_more: false })
        : JSON.stringify({ error: { message: 'Incorrect API key provided: sk-test-0123456789abcdef' } }),
    );
  }
  answer(...answers: Answer[]) {
    this.answers.push(...answers);
    return this;
  }
  get left() {
    return this.answers.length;
  }
  /** The next answers, in Anthropic's own format. */
  anthropic(...says: Says[]) {
    return this.answer(
      ...says.map(
        (s): Answer =>
          (r) =>
            this.stream(r, anthropicEvents(s)),
      ),
    );
  }
  openai(...says: Says[]) {
    return this.answer(
      ...says.map(
        (s): Answer =>
          (r) =>
            this.stream(r, openaiEvents(s)),
      ),
    );
  }
  compatible(...says: Says[]) {
    return this.answer(
      ...says.map(
        (s): Answer =>
          (r) =>
            this.stream(r, compatibleEvents(s)),
      ),
    );
  }
  error(status: number, body: unknown, headers: Record<string, string> = {}) {
    return this.answer((r) => {
      r.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
    });
  }
  async stream(response: ServerResponse, events: Array<[string, unknown]>, end = true) {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [name, data] of events) {
      if (response.destroyed) return;
      response.write(
        `${name ? `event: ${name}\n` : ''}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`,
      );
      if (this.pace) await new Promise((r) => setTimeout(r, this.pace));
    }
    if (end) response.end();
  }
}

export function anthropicEvents(says: Says): Array<[string, unknown]> {
  const events: Array<Record<string, unknown> & { type: string }> = [
    {
      type: 'message_start',
      message: {
        usage: { input_tokens: says.tokens?.[0] ?? 100, cache_read_input_tokens: 20, output_tokens: 1 },
      },
    },
    { type: 'ping' },
  ];
  let index = 0;
  const block = (start: unknown, deltas: unknown[]) => {
    events.push({ type: 'content_block_start', index, content_block: start });
    for (const delta of deltas) events.push({ type: 'content_block_delta', index, delta });
    events.push({ type: 'content_block_stop', index });
    index++;
  };
  if (says.thought !== undefined) {
    block({ type: 'thinking', thinking: '', signature: '' }, [
      ...pieces(says.thought).map((thinking) => ({ type: 'thinking_delta', thinking })),
      { type: 'signature_delta', signature: `signed-${says.thought}` },
    ]);
  }
  if (says.text) {
    block(
      { type: 'text', text: '' },
      pieces(says.text).map((text) => ({ type: 'text_delta', text })),
    );
  }
  for (const call of says.calls ?? []) {
    const raw = call.raw ?? JSON.stringify(call.input ?? {});
    block(
      { type: 'tool_use', id: `toolu_${++calls}`, name: call.name, input: {} },
      pieces(raw).map((partial_json) => ({ type: 'input_json_delta', partial_json })),
    );
  }
  const reason = says.cut ? 'max_tokens' : says.refusal ? 'refusal' : says.calls ? 'tool_use' : 'end_turn';
  events.push({
    type: 'message_delta',
    delta: { stop_reason: reason, ...(says.refusal ? { stop_details: { explanation: says.refusal } } : {}) },
    usage: { output_tokens: says.tokens?.[1] ?? 10 },
  });
  events.push({ type: 'message_stop' });
  return events.map((e) => [e.type, e]);
}

export function openaiEvents(says: Says): Array<[string, unknown]> {
  const events: Array<Record<string, unknown> & { type: string }> = [
    { type: 'response.created', response: {} },
  ];
  let output_index = 0;
  const item = (
    first: Record<string, unknown>,
    deltas: Array<Record<string, unknown> & { type: string }>,
    last: unknown,
  ) => {
    events.push({ type: 'response.output_item.added', output_index, item: first });
    for (const d of deltas) events.push({ ...d, output_index });
    events.push({ type: 'response.output_item.done', output_index, item: last });
    output_index++;
  };
  if (says.thought !== undefined) {
    const reasoning = {
      type: 'reasoning',
      id: `rs_${++calls}`,
      encrypted_content: `secret-${says.thought}`,
      summary: [],
    };
    item(reasoning, [], reasoning);
  }
  if (says.text || says.refusal) {
    const content = says.refusal
      ? { type: 'refusal', refusal: says.refusal }
      : { type: 'output_text', text: says.text };
    item(
      { type: 'message', role: 'assistant', content: [] },
      says.text ? pieces(says.text).map((delta) => ({ type: 'response.output_text.delta', delta })) : [],
      { type: 'message', role: 'assistant', content: [content] },
    );
  }
  for (const call of says.calls ?? []) {
    const raw = call.raw ?? JSON.stringify(call.input ?? {});
    const base = { type: 'function_call', id: `fc_${++calls}`, call_id: `call_${calls}`, name: call.name };
    item(
      { ...base, arguments: '' },
      pieces(raw).map((delta) => ({ type: 'response.function_call_arguments.delta', delta })),
      { ...base, arguments: raw },
    );
  }
  const type = says.cut ? 'response.incomplete' : 'response.completed';
  events.push({
    type,
    response: {
      usage: { input_tokens: says.tokens?.[0] ?? 100, output_tokens: says.tokens?.[1] ?? 10 },
      ...(says.cut ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
    },
  });
  return events.map((e) => [e.type, e]);
}

export function compatibleEvents(says: Says): Array<[string, unknown]> {
  const chunk = (delta: unknown, more: Record<string, unknown> = {}): [string, unknown] => [
    '',
    { choices: [{ index: 0, delta, finish_reason: null, ...more }] },
  ];
  const events: Array<[string, unknown]> = [chunk({ role: 'assistant', content: '' })];
  if (says.thought) for (const reasoning of pieces(says.thought)) events.push(chunk({ reasoning }));
  if (says.text) for (const content of pieces(says.text)) events.push(chunk({ content }));
  for (const [index, call] of (says.calls ?? []).entries()) {
    const raw = call.raw ?? JSON.stringify(call.input ?? {});
    events.push(
      chunk({
        tool_calls: [
          {
            index,
            id: `call_${++calls}`,
            type: 'function',
            function: { name: call.name, arguments: '' },
            extra_content: { google: { thought_signature: `sig-${index}` } },
          },
        ],
      }),
    );
    for (const text of pieces(raw))
      events.push(chunk({ tool_calls: [{ index, function: { arguments: text } }] }));
  }
  const reason = says.cut ? 'length' : says.refusal ? 'content_filter' : says.calls ? 'tool_calls' : 'stop';
  events.push(chunk({}, { finish_reason: reason }));
  events.push([
    '',
    {
      choices: [],
      usage: {
        prompt_tokens: says.tokens?.[0] ?? 100,
        completion_tokens: says.tokens?.[1] ?? 10,
        cost: 0.002,
      },
    },
  ]);
  events.push(['', '[DONE]']);
  return events;
}
