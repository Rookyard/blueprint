import { beforeEach, expect, it, vi } from 'vitest';
import type { ApiClient, GraphDelta, ProjectGraph } from '../../shared';
import { connectApi } from '../api';
import { startGraph, useGraph } from './graph';

const listeners = new Map<string, (payload: unknown) => void>();
const say = (event: string, payload: unknown = {}) => listeners.get(event)?.(payload);
const delta = (version: number, name: string): GraphDelta => ({
  version,
  status: 'ready',
  files: { [name]: { path: name, language: 'typescript', lines: 1, symbols: [], imports: [], packages: [] } },
  symbols: {},
  wires: {},
});
let answer: (version: number) => void = () => {};
const get = vi.fn(
  async (): Promise<ProjectGraph> => ({
    version: 9,
    status: 'ready',
    files: {},
    symbols: {},
    wires: {},
    areas: [],
  }),
);

beforeEach(() => {
  listeners.clear();
  get.mockClear();
  connectApi({
    on: (event: string, listener: (payload: unknown) => void) => {
      listeners.set(event, listener);
      return () => {};
    },
    projects: { current: async () => null },
    graph: {
      get,
      version: () =>
        new Promise<number>((resolve) => {
          answer = resolve;
        }),
    },
  } as unknown as ApiClient);
  startGraph();
  say('projects:closed');
});

it('builds the graph from its updates, without asking for all of it once more', async () => {
  say('projects:opened');
  say('graph:changed', delta(1, 'a.ts'));
  say('graph:changed', delta(2, 'b.ts'));
  answer(2);
  await vi.waitFor(() => expect(Object.keys(useGraph.getState().graph.files)).toEqual(['a.ts', 'b.ts']));
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(get).not.toHaveBeenCalled();
});

it('asks for all of it when it came in late', async () => {
  say('projects:opened');
  say('graph:changed', delta(8, 'late.ts'));
  answer(9);
  await vi.waitFor(() => expect(useGraph.getState().graph.version).toBe(9));
  expect(get).toHaveBeenCalledTimes(1);
});
