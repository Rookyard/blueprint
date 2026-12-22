/**
 * Everything that speaks OpenAI's older chat completions, which most other providers and local
 * servers do. Written from their documentation in December 2026: openrouter.ai/docs,
 * ai.google.dev/gemini-api/docs/openai (and .../thought-signatures), docs.ollama.com,
 * lmstudio.ai/docs/developer/openai-compat.
 */
import { type Call, explain, getJson, ProviderError, readEvent, readEvents, withoutKeys } from './http';
import { newest, notForTalking, small } from './models';
import { readWhole } from './partial-json';
import type { Connection, Message, Model, Provider, Question, Reply, ToolCall } from './types';
import { ownBy } from './types';

interface ApiCall {
  index?: number;
  id?: string | null;
  function?: { name?: string | null; arguments?: unknown };
  /** Google keeps a signature here that has to come back with the call. */
  extra_content?: unknown;
}
interface Delta {
  content?: string | null;
  /** Hidden thinking has a different name nearly everywhere. */
  reasoning?: string | null;
  reasoning_content?: string | null;
  reasoning_details?: Array<Record<string, unknown>> | null;
  refusal?: string | null;
  tool_calls?: ApiCall[] | null;
}
interface Chunk {
  choices?: Array<{ delta?: Delta; message?: Delta; finish_reason?: string | null }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } | null;
  error?: { code?: string | number; message?: string; metadata?: unknown } | string | null;
}
interface ApiModel {
  id: string;
  name?: string;
  display_name?: string;
  created?: number;
  context_length?: number;
  top_provider?: { max_completion_tokens?: number | null };
}

interface Options {
  id: string;
  name: string;
  keysPage: string;
  address: string;
  customAddress: boolean;
  needsKey: boolean;
  modelsPath?: string;
  /** Asks something only a good key can, for providers that show their models to anyone. */
  keyPath?: string;
  pick?: (models: Model[]) => Model | undefined;
  /** A stand-in for calls that have no signature, for example from another model. */
  unsigned?: unknown;
}

function callTo(
  who: string,
  connection: Connection,
  path: string,
  signal: AbortSignal,
  body?: unknown,
): Call {
  return {
    fetch: connection.fetch,
    url: `${connection.address}${path}`,
    who,
    key: connection.key,
    local: connection.local,
    headers: connection.key ? { authorization: `Bearer ${connection.key}` } : {},
    body,
    signal,
    // A local model may have to be loaded from disk first.
    patienceMs: connection.local ? 600_000 : 180_000,
  };
}

function compatible(options: Options): Provider {
  const { id, name, keysPage, address, customAddress, needsKey } = options;

  const toApi = (message: Message, own: string): unknown[] => {
    if (message.role === 'person') return [{ role: 'user', content: message.text }];
    if (message.role === 'results') {
      return message.results.map((r) => ({
        role: 'tool',
        tool_call_id: r.id,
        content: r.text || '(nothing)',
      }));
    }
    if (message.own?.by === own) return [message.own.data];
    return [
      {
        role: 'assistant',
        content: message.text || null,
        ...(message.calls.length > 0
          ? {
              tool_calls: message.calls.map((c, index) => ({
                id: c.id,
                type: 'function',
                function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) },
                ...(options.unsigned && index === 0 ? { extra_content: options.unsigned } : {}),
              })),
            }
          : {}),
      },
    ];
  };

  return {
    id,
    name,
    keysPage,
    customAddress,
    needsKey,
    address,
    bindsHistory: false,

    async models(connection, signal) {
      if (options.keyPath) await getJson(callTo(name, connection, options.keyPath, signal));
      const body = (await getJson(callTo(name, connection, options.modelsPath ?? '/models', signal))) as
        | { data?: ApiModel[] }
        | ApiModel[];
      const list = Array.isArray(body) ? body : (body.data ?? []);
      return newest(
        list
          .filter((m) => typeof m?.id === 'string' && !notForTalking.test(m.id))
          .map((m) => ({
            id: m.id,
            name: m.name ?? m.display_name ?? m.id.replace(/^models\//, ''),
            created: m.created,
            room: m.context_length,
            mostOutput: m.top_provider?.max_completion_tokens ?? undefined,
          })),
      );
    },
    pick: options.pick ?? ((models) => models.find((m) => !small.test(m.id)) ?? models[0]),

    async ask(connection, { model, system, tools, messages, signal }: Question, heard) {
      const own = ownBy(id, model.id);
      const body = {
        model: model.id,
        messages: [
          ...(system ? [{ role: 'system', content: system }] : []),
          ...messages.flatMap((m) => toApi(m, own)),
        ],
        ...(tools.length > 0
          ? {
              tools: tools.map((t) => ({
                type: 'function',
                function: { name: t.name, description: t.description, parameters: t.input },
              })),
            }
          : {}),
        stream: true,
        stream_options: { include_usage: true },
      };
      let text = '';
      let refusal: string | undefined;
      let reason = '';
      let usage: Reply['usage'] = { input: 0, output: 0 };
      let heardAny = false;
      const slots: Array<{ id: string; name: string; raw: string; extra?: unknown; index?: number }> = [];
      const thoughts: Array<Record<string, unknown>> = [];

      for await (const { data } of readEvents(callTo(name, connection, '/chat/completions', signal, body))) {
        if (data.trim() === '[DONE]') break;
        const chunk = readEvent<Chunk>(data, name);
        if (chunk.error) {
          const code = typeof chunk.error === 'object' ? Number(chunk.error.code) : Number.NaN;
          const words = withoutKeys(JSON.stringify({ error: chunk.error }), connection.key);
          throw explain(
            { who: name, url: connection.address },
            code >= 400 ? code : 502,
            new Headers(),
            words,
          );
        }
        heardAny = true;
        if (chunk.usage) {
          usage = {
            input: chunk.usage.prompt_tokens ?? 0,
            output: chunk.usage.completion_tokens ?? 0,
            ...(typeof chunk.usage.cost === 'number' ? { costUsd: chunk.usage.cost } : {}),
          };
        }
        const choice = chunk.choices?.[0];
        if (choice?.finish_reason) reason = choice.finish_reason;
        const delta = choice?.delta ?? choice?.message;
        if (!delta) continue;
        const thought = delta.reasoning ?? delta.reasoning_content;
        if (thought) heard({ type: 'thought', text: thought });
        for (const detail of delta.reasoning_details ?? []) joinThought(thoughts, detail);
        if (delta.content) {
          text += delta.content;
          heard({ type: 'text', text: delta.content });
        }
        if (delta.refusal) refusal = (refusal ?? '') + delta.refusal;
        for (const part of delta.tool_calls ?? []) {
          let slot = slots.findLast((s) => s.index === part.index);
          // Some servers number every call 0, and tell them apart by id only.
          if (!slot || (part.id && slot.id && part.id !== slot.id && part.function?.name)) {
            slot = { id: '', name: '', raw: '', index: part.index };
            slots.push(slot);
          }
          if (part.id) slot.id = part.id;
          if (part.function?.name && !slot.name) slot.name = part.function.name;
          const piece = part.function?.arguments;
          if (typeof piece === 'string') slot.raw += piece;
          else if (piece && typeof piece === 'object') slot.raw = JSON.stringify(piece);
          if (part.extra_content) slot.extra = part.extra_content;
          if (!slot.id) slot.id = `call_${slots.indexOf(slot)}_${messages.length}`;
          heard({ type: 'call', id: slot.id, name: slot.name, raw: slot.raw });
        }
      }
      if (!heardAny || (!reason && slots.length === 0 && !text)) {
        throw new ProviderError('network', `The connection to ${name} broke.`);
      }
      const calls: ToolCall[] = slots.map(({ id: callId, name: tool, raw }) => ({
        id: callId,
        name: tool,
        input: readWhole(raw),
        raw,
      }));
      const good = calls.every((c) => c.input !== null) && reason !== 'length';
      let stop: Reply['stop'] = calls.length > 0 ? 'tools' : 'done';
      if (reason === 'length') stop = 'length';
      if (reason === 'content_filter' || (refusal && calls.length === 0)) stop = 'refused';
      return {
        message: {
          role: 'agent',
          text,
          calls,
          ...(good
            ? {
                own: {
                  by: own,
                  data: {
                    role: 'assistant',
                    content: text || null,
                    ...(thoughts.length > 0 ? { reasoning_details: thoughts } : {}),
                    ...(slots.length > 0
                      ? {
                          tool_calls: slots.map((s) => ({
                            id: s.id,
                            type: 'function',
                            function: { name: s.name, arguments: s.raw || '{}' },
                            ...(s.extra ? { extra_content: s.extra } : {}),
                          })),
                        }
                      : {}),
                  },
                },
              }
            : {}),
        },
        stop,
        why: refusal,
        usage,
      };
    },
  };
}

/** Pieces of the same thought arrive one after the other and go back as one. */
function joinThought(all: Array<Record<string, unknown>>, piece: Record<string, unknown>) {
  const last = all.at(-1);
  if (!last || last.type !== piece.type || last.index !== piece.index) {
    all.push({ ...piece });
    return;
  }
  for (const [key, value] of Object.entries(piece)) {
    const joins = key === 'text' || key === 'summary' || key === 'data';
    if (joins && typeof last[key] === 'string' && typeof value === 'string') last[key] += value;
    else if (value !== null && value !== undefined) last[key] = value;
  }
}

/** On a person's own computer, a model made for code is the best guess. */
const forCode = (models: Model[]) =>
  models.find((m) => /cod(e|er|ing)|devstral/i.test(m.id)) ??
  models.find((m) => !small.test(m.id)) ??
  models[0];

export const openrouter = compatible({
  id: 'openrouter',
  name: 'OpenRouter',
  keysPage: 'https://openrouter.ai/settings/keys',
  address: 'https://openrouter.ai/api/v1',
  customAddress: false,
  needsKey: true,
  modelsPath: '/models?supported_parameters=tools',
  keyPath: '/key',
  // Their own way of choosing, so we don't have to favour a maker.
  pick: (models) =>
    models.find((m) => m.id === 'openrouter/auto') ?? models.find((m) => !small.test(m.id)) ?? models[0],
});
export const google = compatible({
  id: 'google',
  name: 'Google Gemini',
  keysPage: 'https://aistudio.google.com/apikey',
  address: 'https://generativelanguage.googleapis.com/v1beta/openai',
  customAddress: false,
  needsKey: true,
  unsigned: { google: { thought_signature: 'skip_thought_signature_validator' } },
  pick: (models) =>
    models.find((m) => /gemini-\d/.test(m.id) && !/lite|nano/.test(m.id)) ??
    models.find((m) => !small.test(m.id)) ??
    models[0],
});
export const ollama = compatible({
  id: 'ollama',
  name: 'Ollama',
  keysPage: 'https://docs.ollama.com',
  address: 'http://localhost:11434/v1',
  customAddress: true,
  needsKey: false,
  pick: forCode,
});
export const lmstudio = compatible({
  id: 'lmstudio',
  name: 'LM Studio',
  keysPage: 'https://lmstudio.ai/docs/developer',
  address: 'http://localhost:1234/v1',
  customAddress: true,
  needsKey: false,
  pick: forCode,
});
export const custom = compatible({
  id: 'custom',
  name: 'Another server',
  keysPage: '',
  address: '',
  customAddress: true,
  needsKey: false,
  pick: forCode,
});
