/**
 * Anthropic's Messages API. Written from its documentation in December 2026:
 * platform.claude.com/docs/en/build-with-claude/streaming, .../api/models/list,
 * .../agents-and-tools/tool-use and .../build-with-claude/preserved-thinking.
 */
import { type Call, explain, getJson, ProviderError, readEvent, readEvents, withoutKeys } from './http';
import { readWhole } from './partial-json';
import type { Connection, Message, Model, Provider, Reply, ToolCall } from './types';
import { ownBy } from './types';

const ID = 'anthropic';
const NAME = 'Anthropic';
const VERSION = '2026-10-21';
/** A long file has to fit in one answer. */
const OUTPUT = 64_000;

interface ApiModel {
  id: string;
  display_name?: string;
  lifecycle?: string;
  line?: string | null;
  max_input_tokens?: number | null;
  max_tokens?: number | null;
  capabilities?: { thinking?: { types?: { adaptive?: { supported?: boolean } } } } | null;
}
interface Block {
  type: string;
  text?: string;
  thinking?: string;
  signature?: string;
  id?: string;
  name?: string;
  input?: unknown;
}
interface StreamEvent {
  type: string;
  index?: number;
  content_block?: Block;
  delta?: {
    type?: string;
    text?: string;
    thinking?: string;
    signature?: string;
    partial_json?: string;
    stop_reason?: string | null;
    stop_details?: { explanation?: string | null } | null;
  };
  message?: { usage?: Usage };
  usage?: Usage;
  error?: { type?: string; message?: string };
}
interface Usage {
  input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  output_tokens?: number | null;
}

function callTo(connection: Connection, path: string, signal: AbortSignal, body?: unknown): Call {
  return {
    fetch: connection.fetch,
    url: `${connection.address}${path}`,
    who: NAME,
    key: connection.key,
    local: connection.local,
    headers: {
      'x-api-key': connection.key ?? '',
      'anthropic-version': VERSION,
    },
    body,
    signal,
    patienceMs: 120_000,
  };
}

function toApi(message: Message, own: string): { role: 'user' | 'assistant'; content: unknown[] } {
  if (message.role === 'person') return { role: 'user', content: [{ type: 'text', text: message.text }] };
  if (message.role === 'results') {
    return {
      role: 'user',
      content: message.results.map((r) => ({
        type: 'tool_result',
        tool_use_id: r.id,
        content: r.text || '(nothing)',
        ...(r.failed ? { is_error: true } : {}),
      })),
    };
  }
  if (message.own?.by === own) return { role: 'assistant', content: message.own.data as unknown[] };
  return {
    role: 'assistant',
    content: [
      ...(message.text.trim() ? [{ type: 'text', text: message.text }] : []),
      ...message.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input ?? {} })),
    ],
  };
}

export const anthropic: Provider = {
  id: ID,
  name: NAME,
  keysPage: 'https://platform.claude.com/keys/api-keys',
  customAddress: false,
  needsKey: true,
  address: 'https://api.anthropic.com',
  bindsHistory: true,

  async models(connection, signal) {
    const found: Model[] = [];
    let after = '';
    // Newest first, in pages. A few pages are more than there are models.
    for (let page = 0; page < 5; page++) {
      const query = `?limit=100${after ? `&after_id=${encodeURIComponent(after)}` : ''}`;
      const body = (await getJson(callTo(connection, `/v1/models${query}`, signal))) as {
        data?: ApiModel[];
        has_more?: boolean;
        last_id?: string;
      };
      for (const m of body.data ?? []) {
        if (m.lifecycle === 'retired') continue;
        found.push({
          id: m.id,
          name: m.display_name ?? m.id,
          room: m.max_input_tokens ?? undefined,
          mostOutput: m.max_tokens ?? undefined,
          thinks: m.capabilities?.thinking?.types?.adaptive?.supported === true,
          line: m.lifecycle === 'deprecated' ? undefined : (m.line ?? undefined),
        });
      }
      if (!body.has_more || !body.last_id) break;
      after = body.last_id;
    }
    return found;
  },
  // The line in the middle: strong enough for real work, without the highest price.
  pick: (models) => models.find((m) => m.line === 'sonnet') ?? models[0],

  async ask(connection, { model, system, tools, messages, signal, brief }, heard) {
    const own = ownBy(ID, model.id);
    const body = {
      model: model.id,
      max_tokens: brief ? 1024 : Math.min(OUTPUT, model.mostOutput ?? OUTPUT),
      stream: true,
      ...(system ? { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] } : {}),
      ...(tools.length > 0
        ? {
            tools: tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.input,
              // Sends arguments as they're written instead of all at the end.
              eager_input_streaming: true,
            })),
          }
        : {}),
      // Moves along with the conversation, so what was sent before costs a fraction.
      cache_control: { type: 'ephemeral' },
      ...(model.thinks && !brief ? { thinking: { type: 'adaptive', display: 'summarized' } } : {}),
      messages: messages.map((m) => toApi(m, own)),
    };
    const blocks: Block[] = [];
    const raws = new Map<number, string>();
    const usage: Usage = {};
    let reason = '';
    let why: string | undefined;
    let finished = false;
    for await (const { data } of readEvents(callTo(connection, '/v1/messages', signal, body))) {
      const event = readEvent<StreamEvent>(data, NAME);
      const index = event.index ?? 0;
      const block = blocks[index];
      if (event.type === 'content_block_start' && event.content_block) {
        blocks[index] = { ...event.content_block };
        if (event.content_block.type === 'tool_use') {
          raws.set(index, '');
          heard({
            type: 'call',
            id: event.content_block.id ?? '',
            name: event.content_block.name ?? '',
            raw: '',
          });
        }
      } else if (event.type === 'content_block_delta' && block && event.delta) {
        const { delta } = event;
        if (delta.type === 'text_delta' && delta.text) {
          block.text = (block.text ?? '') + delta.text;
          heard({ type: 'text', text: delta.text });
        } else if (delta.type === 'thinking_delta' && delta.thinking) {
          block.thinking = (block.thinking ?? '') + delta.thinking;
          heard({ type: 'thought', text: delta.thinking });
        } else if (delta.type === 'signature_delta' && delta.signature) {
          block.signature = (block.signature ?? '') + delta.signature;
        } else if (delta.type === 'input_json_delta') {
          const raw = (raws.get(index) ?? '') + (delta.partial_json ?? '');
          raws.set(index, raw);
          heard({ type: 'call', id: block.id ?? '', name: block.name ?? '', raw });
        }
      } else if (event.type === 'message_start') Object.assign(usage, event.message?.usage);
      else if (event.type === 'message_delta') {
        // These are totals, not additions.
        for (const [name, value] of Object.entries(event.usage ?? {})) {
          if (typeof value === 'number') usage[name as keyof Usage] = value;
        }
        reason = event.delta?.stop_reason ?? reason;
        why = event.delta?.stop_details?.explanation ?? why;
      } else if (event.type === 'message_stop') finished = true;
      else if (event.type === 'error') {
        const text = withoutKeys(data, connection.key);
        const status = event.error?.type === 'invalid_request_error' ? 400 : 529;
        throw explain({ who: NAME, url: connection.address }, status, new Headers(), text);
      }
    }
    if (!finished && !reason) throw new ProviderError('network', `The connection to ${NAME} broke.`);

    const calls: ToolCall[] = [];
    for (const [index, block] of blocks.entries()) {
      if (block?.type !== 'tool_use') continue;
      const raw = raws.get(index) ?? '';
      const input = readWhole(raw);
      block.input = input ?? {};
      calls.push({ id: block.id ?? '', name: block.name ?? '', input, raw });
    }
    const content = blocks.filter((b) => b && !(b.type === 'text' && !b.text?.trim()));
    return {
      message: {
        role: 'agent',
        text: content.map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join(''),
        calls,
        own: { by: own, data: content },
      },
      stop: stopOf(reason, calls.length > 0),
      why,
      usage: {
        input:
          (usage.input_tokens ?? 0) +
          (usage.cache_creation_input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0),
        output: usage.output_tokens ?? 0,
      },
    };
  },
};

function stopOf(reason: string, calls: boolean): Reply['stop'] {
  if (reason === 'refusal') return 'refused';
  if (reason === 'max_tokens') return 'length';
  if (reason === 'model_context_window_exceeded') return 'full';
  if (reason === 'tool_use') return 'tools';
  return calls ? 'length' : 'done';
}
