/** Agents that do exactly what a test says. */
import {
  type ApiEvents,
  type ChatItem,
  type ConnectedAgent,
  defaultSettings,
  newId,
  type PromptInput,
  type Settings,
} from '../../shared';
import { readHere } from '../analysis/service';
import { Emitter } from '../emitter';
import { MemoryFolder } from '../platform/memory';
import type { AgentDriver, DriverContext, DriverSession, TurnResult } from '../ports';
import { OpenProject } from '../project';
import { AgentsService } from './service';

export interface FakeTurn {
  context: DriverContext;
  input: PromptInput;
  /** Which message this is for that program, from 0. */
  count: number;
  stopped: () => boolean;
}
export type Script = (turn: FakeTurn) => Promise<TurnResult | undefined> | Promise<void>;

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const line = (text: string, streaming = false, id = newId('i')): ChatItem => ({
  id,
  at: new Date().toISOString(),
  type: 'agent',
  text,
  streaming,
});

export const fakeAgent = (id: string, name = id): ConnectedAgent => ({
  id,
  kind: `fake-${id}`,
  name,
  color: 0,
  auth: 'none',
  hasKey: false,
  addedAt: '2026-01-01T00:00:00.000Z',
});

export async function agentWorld(options: {
  files?: Record<string, string>;
  scripts: Record<string, Script>;
  settings?: (settings: Settings) => void;
  /** For opening the same project again. */
  folder?: MemoryFolder;
  data?: MemoryFolder;
  session?: (id: string) => Partial<DriverSession>;
  /** Makes it look like a real folder with a watcher. The files are still in memory. */
  root?: string;
}) {
  const emitter = new Emitter();
  const settings = defaultSettings();
  options.settings?.(settings);
  const folder = options.folder ?? new MemoryFolder('test', options.files ?? {});
  const data = options.data ?? new MemoryFolder('data');
  const events: Array<{ [E in keyof ApiEvents]: [E, ApiEvents[E]] }[keyof ApiEvents]> = [];
  for (const name of [
    'agents:session',
    'agents:items',
    'agents:focus',
    'agents:swarm',
    'agents:session-ended',
  ] as const) {
    emitter.on(name, (payload) => events.push([name, payload] as never));
  }
  const open = async () => {
    const project = new OpenProject(
      {
        id: 'test',
        root: options.root ?? null,
        isSample: false,
        folder,
        data,
        readGraph: readHere(folder),
        hide: () => settings.files.hide,
        trash: async (paths) => {
          for (const path of paths) await folder.remove(path);
        },
      },
      emitter,
    );
    await project.start();
    return project;
  };
  let project: OpenProject | null = await open();
  const started: Record<string, number> = {};
  const contexts: DriverContext[] = [];
  const driver: AgentDriver = {
    handles: () => true,
    check: async () => ({ ok: true, message: 'Ready' }),
    start: async (context) => {
      const { id } = context.agent;
      started[id] = (started[id] ?? 0) + 1;
      contexts.push(context);
      let stopped = false;
      let count = 0;
      return {
        send: async (input) => {
          stopped = false;
          const script = options.scripts[id];
          const result = await script?.({ context, input, count: count++, stopped: () => stopped });
          return result ?? { reason: stopped ? 'stopped' : 'done' };
        },
        stop: async () => {
          stopped = true;
        },
        close: async () => {
          stopped = true;
        },
        ...options.session?.(id),
      };
    },
  };
  let agents = Object.keys(options.scripts).map((id) => fakeAgent(id));
  const service = new AgentsService(
    {
      drivers: [driver],
      detect: async () => [],
      load: async () => agents,
      save: async (next) => {
        agents = next;
      },
      setKey: async () => {},
      key: async () => null,
      makeProfile: async () => undefined,
      signIn: async () => ({ terminalId: '' }),
      install: async () => ({ terminalId: '' }),
      pickProgram: async () => null,
      forgetProgram: async (kind) => ({ kind, found: false, signedIn: 'unknown' }),
    },
    emitter,
    () => settings,
    () => project,
  );
  const idle = async (id: string) => {
    for (let i = 0; i < 600; i++) {
      const session = (await service.sessions()).find((s) => s.id === id);
      if (session && ['ready', 'failed'].includes(session.status)) return session;
      await sleep(5);
    }
    throw new Error('It never finished.');
  };
  return {
    service,
    emitter,
    settings,
    folder,
    data,
    events,
    started,
    contexts,
    idle,
    get project() {
      if (!project) throw new Error('closed');
      return project;
    },
    text: async (path: string) => {
      const bytes = await folder.read(path);
      return bytes ? new TextDecoder().decode(bytes) : null;
    },
    async close() {
      const gone = project;
      project = null;
      await gone?.stop();
      emitter.emit('projects:closed', { id: 'test' });
    },
  };
}
export async function until(check: () => boolean | Promise<boolean>, what = 'that') {
  for (let i = 0; i < 800; i++) {
    if (await check()) return;
    await sleep(5);
  }
  throw new Error(`Waited too long for ${what}.`);
}
