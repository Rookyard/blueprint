/** A project folder and a conversation for driver tests, with everything written down. */
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { toBytes } from '../../../src/core/platform';
import type { AskInput, DriverContext } from '../../../src/core/ports';
import { DiskFolder } from '../../../src/main/platform/disk';
import type { ChatItem, ConnectedAgent, Focus, ProjectGraph } from '../../../src/shared';

export interface Bench {
  root: string;
  context: DriverContext;
  /** The conversation as the screen would show it. */
  items(): ChatItem[];
  said(): string;
  asked: AskInput[];
  written: string[];
  announced: string[];
  focus: Array<Omit<Focus, 'sessionId' | 'agentId' | 'at'> | null>;
  /** How questions get answered: an option's meaning, or never. */
  answer: 'allow' | 'always' | 'deny' | 'never';
  clean(): Promise<void>;
}

export async function bench(
  agent: Partial<ConnectedAgent> = {},
  extra: Partial<DriverContext> = {},
): Promise<Bench> {
  // On a Mac this folder is behind a link, and programs tell the address without it.
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'driver ')));
  const root = path.join(home, 'my project');
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(home, 'secret.txt'), 'secret');
  await writeFile(path.join(root, 'src/cart.ts'), 'export function total() {\n  return 1;\n}\n');
  const items = new Map<string, ChatItem>();
  const folder = new DiskFolder(root);
  const graph = {
    files: { 'src/cart.ts': { symbols: ['src/cart.ts#total'] } },
    symbols: {
      'src/cart.ts#total': {
        id: 'src/cart.ts#total',
        name: 'total',
        kind: 'function',
        path: 'src/cart.ts',
        range: { start: { line: 1, column: 0 }, end: { line: 3, column: 1 } },
      },
    },
  } as unknown as ProjectGraph;
  const bench: Bench = {
    root,
    items: () => [...items.values()],
    said: () =>
      [...items.values()]
        .filter((i) => i.type === 'agent')
        .map((i) => i.text)
        .join('|'),
    asked: [],
    written: [],
    announced: [],
    focus: [],
    answer: 'allow',
    clean: () => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }),
    context: {
      sessionId: 's_1',
      agent: {
        id: 'agent_1',
        kind: 'fake',
        name: 'Fake',
        color: 0,
        auth: 'own-sign-in',
        hasKey: false,
        addedAt: '',
        ...agent,
      },
      actor: { kind: 'agent', agentId: 'agent_1', sessionId: 's_1', name: 'Fake' },
      folder,
      root,
      isSample: false,
      key: async () => null,
      say: (item) => void items.set(item.id, structuredClone(item)),
      focus: (focus) => void bench.focus.push(focus),
      ask: (input) => {
        bench.asked.push(input);
        if (bench.answer === 'never') return new Promise(() => {});
        return Promise.resolve(input.options.find((o) => o.meaning === bench.answer)?.id ?? '');
      },
      writeFile: async (file, text) => {
        bench.written.push(file);
        await folder.write(file, toBytes(text));
      },
      removeFile: (file) => folder.remove(file),
      willChange: (file) => void bench.announced.push(file),
      addNote: () => Promise.reject(new Error('not here')),
      graph: async () => graph,
      wantsNotes: () => 'always',
      ...extra,
    },
  };
  return bench;
}

/** Windows itself can't start programs without a few of these. */
export const needed = Object.fromEntries(
  ['SystemRoot', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA'].flatMap(
    (name) => (process.platform === 'win32' && process.env[name] ? [[name, process.env[name]]] : []),
  ),
);
export const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
export async function until(look: () => boolean, patience = 5000): Promise<void> {
  for (const end = Date.now() + patience; Date.now() < end; ) {
    if (look()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('It never happened.');
}
