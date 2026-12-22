/** Small tools the timeline is built from: line checksums, compression, taking turns. */
import { toBytes, toText } from '../platform';

/** 53 bits, quick, and plenty to notice a damaged line. Contents use sha-256 instead. */
export function checksum(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
}

export const toLine = (value: unknown): string => {
  const json = JSON.stringify(value);
  return `${checksum(json)} ${json}\n`;
};
/** Null for a line that was cut short or changed. */
export function fromLine(line: string): unknown {
  if (line.length < 16 || line[14] !== ' ') return null;
  const json = line.slice(15);
  if (checksum(json) !== line.slice(0, 14)) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
/** Every line that is whole. Anything damaged is left out, and nothing around it is lost. */
export function readLines(bytes: Uint8Array): { values: unknown[]; damaged: number } {
  const values: unknown[] = [];
  let damaged = 0;
  for (const line of toText(bytes).split('\n')) {
    if (line === '') continue;
    const value = fromLine(line);
    if (value === null) damaged++;
    else values.push(value);
  }
  return { values, damaged };
}

type Transform = { readable: ReadableStream; writable: WritableStream };
async function through(bytes: Uint8Array, stream: Transform): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // Problems show up on the reading side, so they're only waited for there.
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
  }
  return join(chunks, length);
}
export function join(chunks: Uint8Array[], length = chunks.reduce((n, c) => n + c.length, 0)): Uint8Array {
  const all = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

const PLAIN = 0;
const DEFLATED = 1;
/** One byte that says how, then the contents. */
export async function pack(bytes: Uint8Array): Promise<Uint8Array> {
  const tag = (kind: number, body: Uint8Array) => join([Uint8Array.of(kind), body]);
  if (bytes.length < 160) return tag(PLAIN, bytes);
  const small = await through(bytes, new CompressionStream('deflate-raw') as unknown as Transform);
  return small.length < bytes.length ? tag(DEFLATED, small) : tag(PLAIN, bytes);
}
/** Throws on damage. Callers check the sha-256 as well. */
export async function unpack(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes[0] === PLAIN) return bytes.slice(1);
  if (bytes[0] !== DEFLATED) throw new Error('Unknown packing.');
  return through(bytes.slice(1), new DecompressionStream('deflate-raw') as unknown as Transform);
}

/**
 * Runs work on a list, a few at a time. When one fails no new ones start, and it only throws once
 * those already running have ended, so nothing is still going on behind the caller's back.
 */
export async function each<T>(list: readonly T[], atOnce: number, work: (item: T) => Promise<void>) {
  let next = 0;
  let failed: { error: unknown } | null = null;
  const lane = async () => {
    while (next < list.length && !failed) {
      const item = list[next++] as T;
      try {
        await work(item);
      } catch (error) {
        failed ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, list.length) }, lane));
  if (failed) throw (failed as { error: unknown }).error;
}

/** One at a time, in order. A failure doesn't hold up what comes after it. */
export class Queue {
  private last: Promise<unknown> = Promise.resolve();
  run = <T>(work: () => Promise<T>): Promise<T> => {
    const result = this.last.then(work, work);
    this.last = result.catch(() => {});
    return result;
  };
}

export const encodeLines = (values: unknown[]): Uint8Array => toBytes(values.map(toLine).join(''));
