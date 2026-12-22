import { beforeEach, expect, it } from 'vitest';
import type { ApiClient, ApiEvents, EventName, ProjectGraph } from '../../shared';
import { connectApi } from '../api';
import { startGraph, useGraph } from './graph';

const graph = (version: number, file: string): ProjectGraph => ({
  version,
  status: 'ready',
  files: { [file]: { path: file, language: 'typescript', lines: 1, symbols: [], imports: [], packages: [] } },
  symbols: {},
  wires: {},
  areas: [],
});
let listeners: Map<string, (payload: never) => void>;
let answers: Array<(graph: ProjectGraph) => void>;
const tell = <E extends EventName>(event: E, payload: ApiEvents[E]) =>
  listeners.get(event)?.(payload as never);
const files = () => Object.keys(useGraph.getState().graph.files);
const settle = () => new Promise((r) => setTimeout(r));

beforeEach(() => {
  listeners = new Map();
  answers = [];
  connectApi({
    on: (event: string, listener: (payload: never) => void) => {
      listeners.set(event, listener);
      return () => {};
    },
    projects: { current: async () => null },
    graph: {
      version: async () => 9,
      get: () => new Promise<ProjectGraph>((resolve) => answers.push(resolve)),
    },
  } as unknown as ApiClient);
  startGraph();
  tell('projects:closed', { id: 'before' });
});

it('never shows the blueprint of the project that was open before', async () => {
  tell('projects:opened', {} as never);
  await settle();
  tell('projects:closed', { id: 'a' });
  tell('projects:opened', {} as never);
  await settle();
  answers[1]?.(graph(1, 'b.ts'));
  await settle();
  answers[0]?.(graph(9, 'a.ts'));
  await settle();
  expect(files()).toEqual(['b.ts']);
});

it('keeps what arrived while the whole answer was on its way', async () => {
  tell('projects:opened', {} as never);
  const { files: early } = graph(1, 'early.ts');
  tell('graph:changed', { version: 1, status: 'reading', files: early, symbols: {}, wires: {} });
  expect(files()).toEqual(['early.ts']);
  const { files: later } = graph(3, 'later.ts');
  tell('graph:changed', { version: 2, status: 'ready', files: later, symbols: {}, wires: {} });
  await settle();
  answers[0]?.(graph(1, 'early.ts'));
  await settle();
  expect(files()).toEqual(['early.ts', 'later.ts']);
});
