/** Both ends of the line between the window and the desktop, joined together. */
import { beforeEach, expect, it, vi } from 'vitest';
import { type Handlers, sender, serveApi } from '../../src/main/rpc';
import { clientFromBridge } from '../../src/renderer/api';
import { AppError, type Bridge, type GraphDelta, type RpcReply } from '../../src/shared';

type Handler = (event: unknown, ...args: unknown[]) => Promise<RpcReply>;
const desktop = vi.hoisted(() => ({ handler: undefined as unknown }));
vi.mock('electron', () => ({
  ipcMain: {
    handle: (_channel: string, handler: unknown) => {
      desktop.handler = handler;
    },
  },
}));

const crossed: unknown[] = [];
let listeners: Array<[string, (payload: unknown) => void]> = [];
const frame = {};
const contents = {
  mainFrame: frame,
  isDestroyed: () => false,
  send: (_channel: string, name: string, payload: unknown) => {
    crossed.push(payload);
    for (const [event, listener] of listeners) if (event === name) listener(structuredClone(payload));
  },
};
const bridge: Bridge = {
  call: async (domain, method, args) => {
    const event = { sender: contents, senderFrame: frame };
    const reply = await (desktop.handler as Handler)(event, domain, method, structuredClone(args));
    crossed.push(reply);
    return structuredClone(reply);
  },
  on: (event, listener) => {
    listeners.push([event, listener]);
    return () => {};
  },
  pathOf: () => '',
};
const graph = {
  version: 3,
  status: 'ready',
  files: { 'a.ts': { lines: 1 } },
  symbols: {},
  wires: {},
  areas: [],
};
const asContents = contents as unknown as Parameters<typeof sender>[0] extends () => infer C ? C : never;

beforeEach(() => {
  crossed.length = 0;
  listeners = [];
  serveApi(
    {
      graph: { get: async () => graph, symbolAt: async () => null },
      files: {
        all: async () => ['a.ts'],
        read: async () => {
          throw new AppError('no-file', 'Gone.', 'Look elsewhere.');
        },
      },
    } as unknown as Handlers,
    () => asContents,
  );
});

it('brings the whole graph over as one text, and nobody using it can tell', async () => {
  const api = clientFromBridge(bridge);
  expect(await api.graph.get()).toEqual(graph);
  expect(crossed).toEqual([{ ok: true, value: undefined, text: JSON.stringify(graph) }]);
  expect(await api.files.all()).toEqual(['a.ts']);

  const heard: GraphDelta[] = [];
  api.on('graph:changed', (delta) => heard.push(delta));
  const delta: GraphDelta = { version: 4, status: 'ready', files: { 'a.ts': null }, symbols: {}, wires: {} };
  sender(() => asContents)('graph:changed', delta);
  expect(heard).toEqual([delta]);
  expect(typeof crossed.at(-1)).toBe('string');
});

it('leaves small answers, news and errors as they are', async () => {
  const api = clientFromBridge(bridge);
  expect(await api.graph.symbolAt('a.ts', 1, 1)).toBeNull();
  expect(crossed).toEqual([{ ok: true, value: null }]);
  await expect(api.files.read('b.ts')).rejects.toMatchObject({ code: 'no-file', hint: 'Look elsewhere.' });
  const heard: unknown[] = [];
  api.on('projects:closed', (gone) => heard.push(gone));
  sender(() => asContents)('projects:closed', { id: 'p' });
  expect(heard).toEqual([{ id: 'p' }]);
});
