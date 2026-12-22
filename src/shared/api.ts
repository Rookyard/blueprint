import type { AgentsApi, AgentsEvents } from './contracts/agents';
import type { AppApi, AppEvents } from './contracts/app';
import type { AppErrorShape, Unsubscribe } from './contracts/common';
import type { FilesApi, FilesEvents } from './contracts/files';
import type { GraphApi, GraphEvents } from './contracts/graph';
import type { HistoryApi, HistoryEvents } from './contracts/history';
import type { NotesApi, NotesEvents } from './contracts/notes';
import type { ProjectsApi, ProjectsEvents } from './contracts/projects';
import type { SettingsApi, SettingsEvents } from './contracts/settings';
import type { TerminalApi, TerminalEvents } from './contracts/terminal';

export interface Api {
  app: AppApi;
  settings: SettingsApi;
  projects: ProjectsApi;
  files: FilesApi;
  graph: GraphApi;
  history: HistoryApi;
  notes: NotesApi;
  agents: AgentsApi;
  terminal: TerminalApi;
}
export type Domain = keyof Api;

export interface ApiEvents
  extends AppEvents,
    SettingsEvents,
    ProjectsEvents,
    FilesEvents,
    GraphEvents,
    HistoryEvents,
    NotesEvents,
    AgentsEvents,
    TerminalEvents {}
export type EventName = keyof ApiEvents;

export type Emit = <E extends EventName>(event: E, payload: ApiEvents[E]) => void;

/** What the preload script puts on `window`, and nothing else. */
export interface Bridge {
  call(domain: string, method: string, args: unknown[]): Promise<RpcReply>;
  on(event: string, listener: (payload: unknown) => void): Unsubscribe;
  /** The address of a file or folder the person dropped on the window. Empty for anything else. */
  pathOf(file: File): string;
}
export type RpcReply = { ok: true; value: unknown; text?: string } | { ok: false; error: AppErrorShape };

/**
 * Answers and news so big that the window would stutter while the browser copies them piece by piece.
 * They cross as one text, which takes a fifth of the time. Only for plain JSON.
 */
export const crossesAsText: ReadonlySet<string> = new Set(['graph.get', 'files.all', 'graph:changed']);

export type ApiClient = Api & {
  on<E extends EventName>(event: E, listener: (payload: ApiEvents[E]) => void): Unsubscribe;
};
