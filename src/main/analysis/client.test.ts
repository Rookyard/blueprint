import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Emitter } from '../../core/emitter';
import type { GraphDelta } from '../../shared';
import { GraphClient, type ReaderProcess } from './client';
import type { FromReader, ToReader } from './protocol';
import { serveReader } from './serve';

let root = '';
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'blueprint-reader-'));
  await writeFile(path.join(root, 'a.ts'), "import { b } from './b';\nexport const a = () => b();\n");
  await writeFile(path.join(root, 'b.ts'), 'export function b(): number { return 1; }\n');
});
afterEach(() => rm(root, { recursive: true, force: true }));

/** Both sides in one thread, with everything copied on the way like between real processes. */
function together() {
  const crash: Array<() => void> = [];
  let hangsAt: string | null = null;
  const start = (): ReaderProcess => {
    let isAlive = true;
    const toDesktop: Array<(message: FromReader) => void> = [];
    const toReader: Array<(message: ToReader) => void> = [];
    const exits: Array<(code: number) => void> = [];
    const post = <T>(listeners: Array<(message: T) => void>, message: T) => {
      const copy = structuredClone(message);
      setImmediate(() => {
        if (isAlive) for (const listener of listeners) listener(copy);
      });
    };
    let hangs = false;
    serveReader({
      send: (m) => {
        // Nobody hears from it again after that.
        if (!hangs) post(toDesktop, m);
        hangs ||= m.say === 'at' && m.path !== null && m.path === hangsAt;
      },
      listen: (l) => toReader.push(l),
    });
    crash.push(() => {
      isAlive = false;
      for (const exit of exits) exit(1);
    });
    return {
      send: (m) => post(toReader, m),
      listen: (l) => toDesktop.push(l),
      onExit: (l) => exits.push(l),
      kill: () => {
        isAlive = false;
      },
    };
  };
  const emitter = new Emitter();
  const deltas: GraphDelta[] = [];
  emitter.on('graph:changed', (delta) => deltas.push(delta));
  const client = new GraphClient(root, async () => ['a.ts', 'b.ts'], emitter, start);
  return {
    client,
    deltas,
    crash: () => crash[crash.length - 1]?.(),
    starts: () => crash.length,
    hangAt: (path: string) => {
      hangsAt = path;
    },
  };
}

describe('reading code in another process', () => {
  it('answers like the service itself', async () => {
    const { client, deltas } = together();
    const graph = await client.get();
    expect(graph.status).toBe('ready');
    expect(Object.keys(graph.wires)).toEqual(['a.ts#a>b.ts#b>calls']);
    expect(deltas.at(-1)?.version).toBe(graph.version);
    expect(await client.symbolAt('b.ts', 1, 20)).toBe('b.ts#b');
    expect(await client.hover('a.ts', 2, 23)).toMatchObject({ symbolId: 'b.ts#b' });
    expect((await client.parts('b.ts#b')).map((p) => p.label)).toEqual(['Give back 1']);
    await client.stop();
    await expect(client.get()).rejects.toMatchObject({ code: 'closed' });
  });
  it('follows changes without making anyone wait', async () => {
    const { client } = together();
    await client.get();
    await writeFile(path.join(root, 'b.ts'), 'export function other() {}\n');
    await client.filesChanged(['b.ts']);
    const graph = await client.get();
    expect(Object.keys(graph.symbols)).toEqual(['a.ts#a', 'b.ts#other']);
    expect(graph.wires).toEqual({});
    await client.stop();
  });
  it('starts over after a crash and tells only what is different', async () => {
    const { client, deltas, crash, starts } = together();
    const before = await client.get();
    await writeFile(
      path.join(root, 'b.ts'),
      'export function b(): number { return 2; }\nexport const c = 1;\n',
    );
    deltas.length = 0;
    crash();
    const after = await client.get();
    expect(starts()).toBe(2);
    expect(deltas).toHaveLength(1);
    expect(Object.keys(deltas[0]?.symbols ?? {})).toEqual(['b.ts#b', 'b.ts#c']);
    expect(after.version).toBe(before.version + 1);
    crash();
    await client.get();
    crash();
    await expect(client.get()).rejects.toMatchObject({ code: 'reader-stopped' });
  });
  it('leaves out a file that it never comes back from, and reads the rest', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { client, hangAt, starts } = together();
      hangAt('b.ts');
      const reading = client.get();
      while (starts() < 2) {
        await vi.advanceTimersByTimeAsync(5000);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const graph = await reading;
      expect(Object.keys(graph.symbols)).toEqual(['a.ts#a']);
      expect(graph.files['b.ts']?.problem).toContain('stopped the code reader');
      expect(graph.status).toBe('ready');
      await client.stop();
    } finally {
      vi.useRealTimers();
    }
  });
  it('leaves out a file that a change made endless', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { client, hangAt, starts } = together();
      await client.get();
      hangAt('b.ts');
      await writeFile(path.join(root, 'b.ts'), 'export function b(): number { return 3; }\nlet endless;\n');
      await client.filesChanged(['b.ts']);
      while (starts() < 2) {
        await vi.advanceTimersByTimeAsync(5000);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const graph = await client.get();
      expect(graph.files['b.ts']?.problem).toContain('stopped the code reader');
      expect(Object.keys(graph.symbols)).toEqual(['a.ts#a']);
      expect(starts()).toBe(2);
      await client.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
