/** A stand-in for the conversation service, for tests of drivers. */
import type { ChatItem, ConnectedAgent, Focus, Settings } from '../../../shared';
import { toBytes } from '../../platform';
import type { AskInput, DriverContext } from '../../ports';
import { openMemoryProject } from '../../testing/project';

export type Tool = Extract<ChatItem, { type: 'tool' }>;

export interface Bench {
  context: DriverContext;
  project: Awaited<ReturnType<typeof openMemoryProject>>['project'];
  folder: Awaited<ReturnType<typeof openMemoryProject>>['folder'];
  items(): ChatItem[];
  tools(): Tool[];
  words(): string;
  /** Every version of every item, in order. */
  log: ChatItem[];
  focus: Array<Omit<Focus, 'sessionId' | 'agentId' | 'at'> | null>;
  asks: AskInput[];
  read(path: string): Promise<string | null>;
}

export async function bench(
  files: Record<string, string>,
  options: {
    agent?: Partial<ConnectedAgent>;
    key?: string | null;
    root?: string | null;
    isSample?: boolean;
    notes?: Settings['agents']['notes'];
    answer?: (ask: AskInput) => string | Promise<string>;
  } = {},
): Promise<Bench> {
  const { project, folder } = await openMemoryProject(files);
  const items = new Map<string, ChatItem>();
  const log: ChatItem[] = [];
  const focus: Bench['focus'] = [];
  const asks: AskInput[] = [];
  const agent: ConnectedAgent = {
    id: 'agent_1',
    kind: 'blueprint-key',
    name: 'Robin',
    color: 0,
    auth: 'api-key',
    hasKey: true,
    addedAt: '2026-12-22T00:00:00.000Z',
    ...options.agent,
  };
  const actor = { kind: 'agent' as const, agentId: agent.id, sessionId: 's_1', name: agent.name };
  const context: DriverContext = {
    sessionId: 's_1',
    agent,
    actor,
    folder,
    root: options.root ?? null,
    isSample: options.isSample ?? false,
    key: async () => (options.key === undefined ? 'sk-test-0123456789abcdef' : options.key),
    say: (item) => {
      items.set(item.id, item);
      log.push(structuredClone(item));
    },
    focus: (next) => focus.push(next),
    ask: async (input) => {
      asks.push(input);
      return (await options.answer?.(input)) ?? 'allow';
    },
    writeFile: async (path, text) => {
      project.attribution.expect(path, actor);
      await folder.write(path, toBytes(text));
      await project.changed([{ path, type: 'changed', kind: 'file', actor }]);
    },
    removeFile: async (path) => {
      project.attribution.expect(path, actor);
      await folder.remove(path);
      await project.changed([{ path, type: 'removed', kind: 'file', actor }]);
    },
    willChange: (path) => project.attribution.expect(path, actor),
    addNote: (draft) => project.notes.add(draft, actor),
    notes: () => project.notes.list(),
    graph: () => project.graph.get(),
    wantsNotes: () => options.notes ?? 'always',
  };
  return {
    context,
    project,
    folder,
    log,
    focus,
    asks,
    items: () => [...items.values()],
    tools: () => [...items.values()].filter((i): i is Tool => i.type === 'tool'),
    words: () => [...items.values()].flatMap((i) => (i.type === 'agent' ? [i.text] : [])).join('\n\n'),
    read: async (path) => {
      const bytes = await folder.read(path);
      return bytes ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) : null;
    },
  };
}
