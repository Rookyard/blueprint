/** One request to a provider: sending it, reading the stream, and saying what went wrong. */
import { AppError } from '../../../../shared';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * `key`: the key was refused. `credit`: the account is out of money or over its limit.
 * `busy`: worth trying again. `too-long`: the conversation doesn't fit. `model`: no such model.
 * `network`: nobody answered. `refused`: something is wrong with what we sent.
 */
export type Trouble = 'key' | 'credit' | 'busy' | 'too-long' | 'model' | 'network' | 'refused';

export class ProviderError extends AppError {
  constructor(
    readonly trouble: Trouble,
    message: string,
    /** How long the provider asked us to wait. */
    readonly waitMs?: number,
  ) {
    super(trouble, message);
  }
}
/** The person pressed stop. */
export class Stopped extends Error {}

/** Takes this key, and anything shaped like one, out of text that people or logs may see. */
export function withoutKeys(text: string, key: string | null): string {
  const clean = key && key.length > 3 ? text.replaceAll(key, '[key]') : text;
  return clean.replace(/\b(?:sk|pk|rk|gsk|xai)[-_][-_A-Za-z0-9.*]{8,}|\bAIza[-_A-Za-z0-9.*]{12,}/g, '[key]');
}

export interface Call {
  fetch: Fetch;
  url: string;
  /** For messages: "Anthropic", "LM Studio". */
  who: string;
  key: string | null;
  /** On this computer or this network, where it's a program that may not be running. */
  local: boolean;
  headers: Record<string, string>;
  body?: unknown;
  signal: AbortSignal;
  /** Nothing at all for this long counts as a lost connection. */
  patienceMs: number;
}

/** Goes off when nothing was heard for a while. */
class Patience {
  private lost = new AbortController();
  private timer: ReturnType<typeof setTimeout> | undefined;
  readonly signal = this.lost.signal;
  constructor(private ms: number) {
    this.heard();
  }
  heard() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.lost.abort(), this.ms);
  }
  end() {
    clearTimeout(this.timer);
  }
}

/** Sends the request. Gives back a good answer, or throws a `ProviderError`. */
async function open(input: Call, patience: Patience): Promise<Response> {
  const { body, signal } = input;
  let response: Response;
  try {
    response = await input.fetch(input.url, {
      method: body === undefined ? 'GET' : 'POST',
      headers:
        body === undefined
          ? { accept: 'application/json', ...input.headers }
          : { accept: 'text/event-stream', 'content-type': 'application/json', ...input.headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.any([signal, patience.signal]),
      // A redirect would send the code and the key to an address nobody chose.
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    if (signal.aborted) throw new Stopped();
    throw noAnswer(input, patience.signal.aborted);
  }
  if (response.ok) return response;
  let said = '';
  try {
    said = (await response.text()).slice(0, 20_000);
  } catch {
    // The status says enough.
  }
  if (signal.aborted) throw new Stopped();
  throw explain(input, response.status, response.headers, withoutKeys(said, input.key));
}

/** Reads a whole JSON answer. */
export async function getJson(input: Call): Promise<unknown> {
  const patience = new Patience(input.patienceMs);
  try {
    const response = await open(input, patience);
    let text: string;
    try {
      text = await response.text();
    } catch {
      if (input.signal.aborted) throw new Stopped();
      throw noAnswer(input, patience.signal.aborted);
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ProviderError(
        'refused',
        `Something answered at ${addressOf(input.url)}, but not in the way a provider does. Check the address.`,
      );
    }
  } finally {
    patience.end();
  }
}

export interface ServerEvent {
  /** `json` when the server sent one whole answer instead of a stream. */
  name: string;
  data: string;
}

/** Reads server-sent events as they come in. */
export async function* readEvents(input: Call): AsyncGenerator<ServerEvent> {
  const patience = new Patience(input.patienceMs);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await open(input, patience);
    if (response.headers.get('content-type')?.includes('application/json') || !response.body) {
      const text = await response.text().catch(() => {
        throw input.signal.aborted ? new Stopped() : noAnswer(input, patience.signal.aborted);
      });
      yield { name: 'json', data: text };
      return;
    }
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let rest = '';
    let name = '';
    let data: string[] = [];
    while (true) {
      const { done, value } = await read(reader, input, patience);
      patience.heard();
      rest += done ? `${decoder.decode()}\n\n` : decoder.decode(value, { stream: true });
      // A lone "\r" at the end may be half of "\r\n", so it waits for the next piece.
      const lines = rest.split(/\r\n|\n|\r(?!$)/);
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (line === '') {
          if (data.length > 0) yield { name, data: data.join('\n') };
          name = '';
          data = [];
        } else if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5));
        else if (line.startsWith('event:')) name = line.slice(6).trim();
        // Lines that start with ":" are only there to keep the connection open.
      }
      if (done) return;
    }
  } finally {
    patience.end();
    // Hangs up when we stop listening early.
    void reader?.cancel().catch(() => {});
  }
}

export function readEvent<T>(data: string, who: string): T {
  try {
    const value = JSON.parse(data) as T;
    if (typeof value === 'object' && value !== null) return value;
  } catch {
    // Said below.
  }
  throw new ProviderError('network', `${who} sent something that makes no sense. Try again.`);
}

async function read(reader: ReadableStreamDefaultReader<Uint8Array>, input: Call, patience: Patience) {
  // Not every `fetch` ends the stream when it's told to stop, so this doesn't count on it.
  const { signal } = input;
  let quit = () => {};
  const over = new Promise<never>((_, reject) => {
    quit = () => reject(signal.aborted ? new Stopped() : noAnswer(input, true));
    signal.addEventListener('abort', quit, { once: true });
    patience.signal.addEventListener('abort', quit, { once: true });
    if (signal.aborted) quit();
  });
  try {
    return await Promise.race([reader.read(), over]);
  } catch (error) {
    if (signal.aborted) throw new Stopped();
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('network', `The connection to ${input.who} broke.`);
  } finally {
    signal.removeEventListener('abort', quit);
    patience.signal.removeEventListener('abort', quit);
  }
}

const addressOf = (url: string) => {
  const { host } = new URL(url);
  return host;
};

function noAnswer({ who, local, url }: Call, slow: boolean): ProviderError {
  if (local) {
    return new ProviderError(
      'network',
      slow
        ? `${who} took too long to answer. A smaller model may work better on this computer.`
        : `Nothing answers at ${addressOf(url)}. Start ${who.replace(/^That /, 'that ')}, then try again.`,
    );
  }
  return new ProviderError(
    'network',
    slow
      ? `${who} stopped answering. Try again in a moment.`
      : `Can't reach ${who}. Check your internet connection, then try again.`,
  );
}

interface Said {
  code: string;
  message: string;
  waitMs?: number;
}
/** Every provider words its errors a little differently. */
export function readError(text: string): Said {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { code: '', message: '' };
  }
  const first = Array.isArray(body) ? body[0] : body;
  const raw = (first as { error?: unknown } | null)?.error ?? first;
  if (typeof raw === 'string') return { code: '', message: raw };
  const error = (raw ?? {}) as Record<string, unknown>;
  const details = error.details as { error_code?: unknown } | Array<Record<string, unknown>> | undefined;
  const list = Array.isArray(details) ? details : [];
  const codes = [
    Array.isArray(details) ? '' : details?.error_code,
    error.code,
    error.type,
    error.status,
    ...list.map((d) => d.reason),
  ];
  const delay = list.map((d) => /^([\d.]+)s$/.exec(String(d.retryDelay ?? ''))?.[1]).find(Boolean);
  return {
    code: codes.filter((c) => typeof c === 'string' && c !== '').join(' '),
    message: typeof error.message === 'string' ? error.message : '',
    waitMs: delay ? Number(delay) * 1000 : undefined,
  };
}

function waitFrom(headers: Headers): number | undefined {
  const ms = Number(headers.get('retry-after-ms') ?? Number.NaN);
  if (ms >= 0) return ms;
  const after = headers.get('retry-after');
  if (!after) return undefined;
  const seconds = Number(after);
  if (seconds >= 0) return seconds * 1000;
  const date = Date.parse(after);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

const OUT_OF_MONEY = /insufficient_quota|credit|spend_limit|usage_limit|billing|exhausted_balance/i;
const TOO_LONG =
  /context_length_exceeded|request_too_large|too long|context (length|window|size)|maximum context|too many (input )?tokens/i;

export function explain(
  { who, url }: Pick<Call, 'who' | 'url'>,
  status: number,
  headers: Headers,
  text: string,
): ProviderError {
  const { code, message, waitMs } = readError(text);
  const words = message.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (status === 401 || /API_KEY_INVALID|api key not valid/i.test(`${code} ${message}`)) {
    return new ProviderError('key', `${who} didn't accept the key. Check it in settings, or make a new one.`);
  }
  if (status === 402 || (status === 429 && OUT_OF_MONEY.test(code))) {
    return new ProviderError(
      'credit',
      `Your ${who} account has no credit left, or it reached its spending limit. You can change that on ${who}'s website.`,
    );
  }
  if (status === 429) {
    return new ProviderError(
      'busy',
      `${who} says this key is sending too much right now.`,
      waitFrom(headers) ?? waitMs,
    );
  }
  if (status === 408 || status === 409 || status >= 500) {
    return new ProviderError('busy', `${who} is having trouble right now.`, waitFrom(headers) ?? waitMs);
  }
  if (status === 413 || (status === 400 && TOO_LONG.test(`${code} ${message}`))) {
    return new ProviderError('too-long', `The conversation is longer than this model can take.`);
  }
  if (/does not support tools|no endpoints found that support tool/i.test(message)) {
    return new ProviderError(
      'model',
      "This model can't use tools, so it can't read or change files. Pick another.",
    );
  }
  if (status === 404) {
    return new ProviderError(
      'model',
      words
        ? `${who} doesn't have that model, or this key can't use it. Pick another. It said: ${words}`
        : `Nothing to talk to at ${addressOf(url)}. Check the address, or pick another model.`,
    );
  }
  if (status === 403) {
    return new ProviderError(
      'refused',
      `${who} doesn't allow this key to do that.${words ? ` It said: ${words}` : ''}`,
    );
  }
  return new ProviderError(
    'refused',
    `${who} didn't take the request.${words ? ` It said: ${words}` : ` It answered with code ${status}.`}`,
  );
}
