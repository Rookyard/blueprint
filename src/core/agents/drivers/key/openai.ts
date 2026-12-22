/**
 * OpenAI's Responses API. Written from its documentation in December 2026:
 * developers.openai.com/api/docs/guides/function-calling, .../guides/reasoning,
 * .../guides/conversation-state, .../guides/error-codes and .../api/reference/resources/responses.
 *
 * Nothing is stored on their side (`store: false`), so every request carries the conversation.
 */
import { type Call, explain, getJson, ProviderError, readEvent, readEvents, withoutKeys } from './http';
import { newest, notForTalking, small } from './models';
import { readWhole } from './partial-json';
import type { Connection, Message, Provider, Reply, ToolCall } from './types';
import { ownBy } from './types';

const ID = 'openai';
const NAME = 'OpenAI';

interface Item {
  type: string;
  id?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  content?: Array<{ type: string; text?: string; refusal?: string }>;
}
interface Answer {
  usage?: { input_tokens?: number; output_tokens?: number } | null;
  incomplete_details?: { reason?: string } | null;
  error?: { code?: string; message?: string } | null;
  output?: Item[];
}
interface StreamEvent {
  type: string;
  output_index?: number;
  item?: Item;
  delta?: string;
  response?: Answer;
  code?: string;
  message?: string;
}

function callTo(connection: Connection, path: string, signal: AbortSignal, body?: unknown): Call {
  return {
    fetch: connection.fetch,
    url: `${connection.address}${path}`,
    who: NAME,
    key: connection.key,
    local: connection.local,
    headers: { authorization: `Bearer ${connection.key ?? ''}` },
    body,
    signal,
    // A hard question can take minutes before the first word.
    patienceMs: 300_000,
  };
}

function toApi(message: Message, own: string): unknown[] {
  if (message.role === 'person') return [{ role: 'user', content: message.text }];
  if (message.role === 'results') {
    return message.results.map((r) => ({ type: 'function_call_output', call_id: r.id, output: r.text }));
  }
  if (message.own?.by === own) return message.own.data as unknown[];
  return [
    ...(message.text.trim() ? [{ role: 'assistant', content: message.text }] : []),
    ...message.calls.map((c) => ({
      type: 'function_call',
      call_id: c.id,
      name: c.name,
      arguments: JSON.stringify(c.input ?? {}),
    })),
  ];
}

export const openai: Provider = {
  id: ID,
  name: NAME,
  keysPage: 'https://platform.openai.com/api-keys',
  customAddress: false,
  needsKey: true,
  address: 'https://api.openai.com/v1',
  bindsHistory: true,

  async models(connection, signal) {
    const body = (await getJson(callTo(connection, '/models', signal))) as {
      data?: Array<{ id: string; created?: number; shutdown_date?: string | null }>;
    };
    return newest(
      (body.data ?? []).filter((m) => !notForTalking.test(m.id)).map((m) => ({ ...m, name: m.id })),
    );
  },
  // Newest first, so the first general one that isn't the small version.
  pick: (models) =>
    models.find((m) => /^gpt-\d/.test(m.id) && !small.test(m.id)) ?? models.find((m) => !small.test(m.id)),

  async ask(connection, { model, system, tools, messages, signal }, heard) {
    const own = ownBy(ID, model.id);
    const body = {
      model: model.id,
      ...(system ? { instructions: system } : {}),
      input: messages.flatMap((m) => toApi(m, own)),
      ...(tools.length > 0
        ? {
            tools: tools.map((t) => ({
              type: 'function',
              name: t.name,
              description: t.description,
              parameters: t.input,
              // Some arguments may be left out, which strict mode doesn't know.
              strict: false,
            })),
          }
        : {}),
      stream: true,
      store: false,
    };
    const items: Item[] = [];
    const raws = new Map<number, string>();
    let answer: Answer | undefined;
    let ending = '';
    for await (const { name, data } of readEvents(callTo(connection, '/responses', signal, body))) {
      if (data === '[DONE]') break;
      const event = readEvent<StreamEvent>(data, NAME);
      const type = event.type ?? name;
      const index = event.output_index ?? 0;
      const item = items[index];
      if (type === 'response.output_item.added' && event.item) {
        items[index] = event.item;
        if (event.item.type === 'function_call') {
          raws.set(index, '');
          heard({ type: 'call', id: event.item.call_id ?? '', name: event.item.name ?? '', raw: '' });
        }
      } else if (type === 'response.output_item.done' && event.item) items[index] = event.item;
      else if (type === 'response.output_text.delta' && event.delta) {
        heard({ type: 'text', text: event.delta });
      } else if (type === 'response.reasoning_summary_text.delta' && event.delta) {
        heard({ type: 'thought', text: event.delta });
      } else if (type === 'response.function_call_arguments.delta' && item) {
        const raw = (raws.get(index) ?? '') + (event.delta ?? '');
        raws.set(index, raw);
        heard({ type: 'call', id: item.call_id ?? '', name: item.name ?? '', raw });
      } else if (type === 'response.completed' || type === 'response.incomplete') {
        answer = event.response;
        ending = type;
      } else if (type === 'response.failed' || type === 'error') {
        const error = event.response?.error ?? { code: event.code, message: event.message };
        const status = /invalid|context_length/i.test(error.code ?? '') ? 400 : 503;
        const limit = /rate_limit|quota|credit|spend|usage_limit/i.test(error.code ?? '');
        const text = withoutKeys(JSON.stringify({ error }), connection.key);
        throw explain({ who: NAME, url: connection.address }, limit ? 429 : status, new Headers(), text);
      }
    }
    if (!answer) throw new ProviderError('network', `The connection to ${NAME} broke.`);

    const output = items.filter(Boolean);
    const calls: ToolCall[] = output
      .filter((i) => i.type === 'function_call')
      .map((i) => {
        const raw = i.arguments ?? '';
        return { id: i.call_id ?? '', name: i.name ?? '', input: readWhole(raw), raw };
      });
    const parts = output.flatMap((i) => (i.type === 'message' ? (i.content ?? []) : []));
    const refusal = parts.find((p) => p.type === 'refusal')?.refusal;
    const reason = answer.incomplete_details?.reason;
    let stop: Reply['stop'] = calls.length > 0 ? 'tools' : 'done';
    if (ending === 'response.incomplete') stop = reason === 'content_filter' ? 'refused' : 'length';
    if (refusal !== undefined && calls.length === 0) stop = 'refused';
    return {
      message: {
        role: 'agent',
        text: parts.map((p) => p.text ?? '').join(''),
        calls,
        // An answer that was cut off can't go back as it is.
        ...(ending === 'response.completed' ? { own: { by: own, data: output } } : {}),
      },
      stop,
      why: refusal,
      usage: { input: answer.usage?.input_tokens ?? 0, output: answer.usage?.output_tokens ?? 0 },
    };
  },
};
