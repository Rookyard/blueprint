import { describe, expect, it } from 'vitest';
import { looksPrivate } from './desk';
import { explain, readEvents, withoutKeys } from './http';
import { nameBeingWritten } from './live';
import { readPartial, readWhole } from './partial-json';
import { connectionFor, isElsewhere, isLocal, tidyAddress } from './providers';
import { middleOut, plain } from './tools';

describe('JSON that is still arriving', () => {
  const whole = {
    path: 'src/a.ts',
    text: 'const a = "x\\y";\n\t// ü 🍵 \u2028 end\n',
    deep: { list: [1, -2.5, true, null, { a: ['b'] }] },
    last: 12,
  };
  it('never throws, never invents, and only ever grows', () => {
    const raw = JSON.stringify(whole).replace('ü', '\\u00fc').replace('🍵', '\\ud83c\\udf75');
    let before = '';
    for (let i = 0; i <= raw.length; i++) {
      const { value, open } = readPartial(raw.slice(0, i));
      if (typeof value.text === 'string') {
        expect(whole.text.startsWith(value.text)).toBe(true);
        expect(value.text.startsWith(before)).toBe(true);
        before = value.text;
        if (value.text !== whole.text) expect(open).toBe('text');
      }
      // Half a number is another number.
      if ('last' in value) expect(value.last).toBe(12);
    }
    expect(readPartial(raw).value).toEqual(whole);
  });
  it('says which text is still open', () => {
    expect(readPartial('{"path":"src/a').open).toBe('path');
    expect(readPartial('{"path":"src/a.ts"').open).toBeNull();
    expect(readPartial('nonsense').value).toEqual({});
    expect(readPartial('').value).toEqual({});
  });
  it('reads finished arguments strictly, apart from line breaks inside text', () => {
    expect(readWhole('{"a":"one\ntwo\t\\"x\\""}')).toEqual({ a: 'one\ntwo\t"x"' });
    expect(readWhole('')).toEqual({});
    expect(readWhole('"{\\"a\\":1}"')).toEqual({ a: 1 });
    for (const bad of ['{"a":"b', '{"a":"b"c"}', '[1]', 'null', '{"a":1} extra'])
      expect(readWhole(bad)).toBeNull();
  });
});

describe('a stream of events', () => {
  const read = async (chunks: Array<string | Uint8Array>) => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(typeof c === 'string' ? encoder.encode(c) : c);
        controller.close();
      },
    });
    const events = readEvents({
      fetch: async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
      url: 'https://example.com',
      who: 'Test',
      key: null,
      local: false,
      headers: {},
      body: {},
      signal: new AbortController().signal,
      patienceMs: 1000,
    });
    const out: Array<[string, string]> = [];
    for await (const { name, data } of events) out.push([name, data]);
    return out;
  };
  it('puts pieces together wherever they were cut', async () => {
    const bytes = new TextEncoder().encode(
      ': hello\r\nevent: one\r\ndata: {"tea":"🍵"}\r\n\r\ndata:a\ndata: b\n\ndata: last',
    );
    const wanted = [
      ['one', '{"tea":"🍵"}'],
      ['', 'a\nb'],
      ['', 'last'],
    ];
    for (let size = 1; size < 9; size++) {
      const chunks: Uint8Array[] = [];
      for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.slice(i, i + size));
      expect(await read(chunks)).toEqual(wanted);
    }
  });
});

describe('addresses', () => {
  it('takes what people type', () => {
    expect(tidyAddress('localhost:11434')).toBe('http://localhost:11434/v1');
    expect(tidyAddress(' http://192.168.1.20:1234/v1/ ')).toBe('http://192.168.1.20:1234/v1');
    expect(tidyAddress('https://llm.example.com/api/v2/chat/completions')).toBe(
      'https://llm.example.com/api/v2',
    );
    expect(tidyAddress('llm.example.com')).toBe('https://llm.example.com/v1');
  });
  it('never sends code over an open connection', () => {
    for (const bad of [
      'http://llm.example.com',
      'http://localhost.example.com',
      'http://10.example.com',
      'ftp://localhost',
      'https://a:b@c.com',
      '',
    ]) {
      expect(() => tidyAddress(bad)).toThrow();
    }
    expect(isLocal('http://127.0.0.1.example.com')).toBe(false);
    expect(isLocal('http://[::1]:11434')).toBe(true);
  });
  it('gives a key only to a secure address or to this computer', () => {
    const at = (address: string, key: string | null) =>
      connectionFor(
        {
          id: 'a',
          kind: 'own',
          name: 'Mine',
          color: 0,
          auth: 'api-key',
          provider: 'custom',
          address,
          hasKey: true,
          addedAt: '',
        },
        fetch,
        key,
      ).connection;
    expect(() => at('http://192.168.1.20:1234', 'secret')).toThrow('could read it');
    expect(at('http://192.168.1.20:1234', null).key).toBeNull();
    expect(at('http://127.0.0.1:1234', 'secret').key).toBe('secret');
    expect(at('https://llm.example.com', 'secret').key).toBe('secret');
  });
  it('knows when a new address is someone else', () => {
    expect(isElsewhere('localhost:1234', 'http://127.0.0.1:8080/v1')).toBe(false);
    expect(isElsewhere('https://a.example/v1', 'a.example')).toBe(false);
    expect(isElsewhere('https://a.example', 'https://a.example.evil.example')).toBe(true);
    expect(isElsewhere('localhost:1234', '192.168.1.2:1234')).toBe(true);
    expect(isElsewhere(undefined, 'https://a.example')).toBe(true);
  });
});

describe('small things that matter', () => {
  it('takes keys out of text', () => {
    expect(withoutKeys('key sk-ant-api03-abcDEF_123456 and AIzaSyA1234567890abcdef!', null)).toBe(
      'key [key] and [key]!',
    );
    expect(withoutKeys('my own-key-here', 'own-key-here')).toBe('my [key]');
    expect(withoutKeys('sk-1 is short', null)).toBe('sk-1 is short');
  });
  it('knows private files', () => {
    for (const p of [
      '.env',
      'app/.env.local',
      'certs/server.key',
      '.npmrc',
      'config/secrets.yaml',
      'id_rsa',
    ]) {
      expect(looksPrivate(p)).toBe(true);
    }
    for (const p of ['.env.example', 'src/keys.ts', 'src/secrets.ts', 'environment.ts'])
      expect(looksPrivate(p)).toBe(false);
  });
  it('names the function being written', () => {
    const name = (text: string, old?: string) => nameBeingWritten('a.tsx', text, old);
    expect(name('import x;\nexport async function load(')).toBe('load');
    expect(name('export function A() {\n  function inner() {}\n')).toBe('A');
    expect(name('const total = (a: number) =>')).toBe('total');
    expect(name('export const Card = memo(')).toBe('Card');
    expect(name('const x = 3;')).toBeUndefined();
    expect(name('function b() {}\nfunction a(', 'function a(')).toBe('b');
    expect(nameBeingWritten('a.py', 'class Cart:\n    def add(self')).toBe('Cart');
    expect(nameBeingWritten('a.css', 'function x()')).toBeUndefined();
  });
  it('cleans command output', () => {
    expect(plain('\u001b[1;32mok\u001b[0m\r\n10%\r50%\rdone\n\u0007')).toBe('ok\ndone\n');
    expect(middleOut('a'.repeat(100), 20)).toMatch(/^a{6}\n\[80 characters left out here\]\na{14}$/);
  });
  it('tells a full account from a busy one, in every dialect', () => {
    const say = (status: number, body: unknown, headers = {}) =>
      explain({ who: 'X', url: 'https://x.example' }, status, new Headers(headers), JSON.stringify(body));
    expect(say(429, { error: { type: 'insufficient_quota', code: 'insufficient_quota' } }).trouble).toBe(
      'credit',
    );
    expect(
      say(429, {
        error: { type: 'rate_limit_error', details: { error_code: 'enforced_spend_limit_reached' } },
      }).trouble,
    ).toBe('credit');
    expect(say(402, { error: { code: 402, message: 'Insufficient credits' } }).trouble).toBe('credit');
    const google = say(429, [
      {
        error: {
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          details: [{ '@type': 'RetryInfo', retryDelay: '34s' }],
        },
      },
    ]);
    expect(google).toMatchObject({ trouble: 'busy', waitMs: 34_000 });
    expect(
      say(400, [{ error: { message: 'API key not valid. Please pass a valid API key.' } }]).trouble,
    ).toBe('key');
    expect(say(503, {}, { 'retry-after-ms': '250' }).waitMs).toBe(250);
    expect(say(400, { error: 'model "x" does not support tools' }).trouble).toBe('model');
  });
});
