import type { IsoTime, ProjectPath, Range, SymbolId } from './common';

/** `claude-code`, `codex`, `gemini-cli`, ... The full list is the catalog in core/agents. */
export type AgentKind = string;

export interface AgentKindInfo {
  kind: AgentKind;
  name: string;
  maker: string;
  /**
   * `installed`: a program the person already has and is signed in to.
   * `api-key`: Blueprint's own agent, talking to a provider with the person's key.
   * `practice`: scripted, needs no account, works only in the practice project.
   */
  connect: 'installed' | 'api-key' | 'practice';
  /** One plain sentence about what it needs. */
  needs: string;
  install?: { command: string; docs: string };
  signIn?: { command: string; docs: string };
  /** What the provider's terms allow, in plain words, with where that was read. */
  terms?: { summary: string; source: string };
  accounts: 'one' | 'many';
  /** An installed program that can also run on an API key instead of its own sign-in. */
  takesKey?: { name: string; keysPage: string };
  keyProviders?: KeyProvider[];
}
export interface KeyProvider {
  id: string;
  name: string;
  keysPage: string;
  /** A local or company server instead of a fixed address. */
  customAddress: boolean;
  /** Where that server usually answers, to start from. */
  usualAddress?: string;
  needsKey: boolean;
}

export interface Detected {
  kind: AgentKind;
  found: boolean;
  program?: string;
  version?: string;
  signedIn: 'yes' | 'no' | 'unknown';
  /** What the program itself says it's signed in with, when it says so. */
  signedInWith?: 'plan' | 'api-key';
  problem?: string;
}

/** An agent the person connected. Two accounts of the same kind are two of these. */
export interface ConnectedAgent {
  id: string;
  kind: AgentKind;
  /** "Claude Code", or what the person called it: "Codex, work". */
  name: string;
  /** Index into the theme's agent colors, 0 to 7. */
  color: number;
  auth: 'own-sign-in' | 'api-key' | 'none';
  /** For a second account: where the program keeps that account's sign-in. */
  profileFolder?: string;
  provider?: string;
  /** The provider's server. For an agent of the person's own (`custom`), the command that starts it. */
  address?: string;
  model?: string;
  /** Keys never leave the main process. The renderer only learns that one exists. */
  hasKey: boolean;
  addedAt: IsoTime;
}

export type SessionStatus =
  | 'starting'
  | 'ready'
  | 'working'
  /** Waiting for the person to allow something or to answer. */
  | 'asking'
  | 'stopped'
  | 'failed';

export interface AgentSession {
  id: string;
  agentId: string;
  title: string;
  status: SessionStatus;
  startedAt: IsoTime;
  lastActiveAt: IsoTime;
  swarmId?: string;
  workspace: 'shared' | 'own-copy';
  models?: Array<{ id: string; name: string }>;
  model?: string;
  modes?: Array<{ id: string; name: string; description?: string }>;
  mode?: string;
  problem?: { message: string; hint?: string };
}

export interface PromptInput {
  text: string;
  attach?: Array<
    | { kind: 'file'; path: ProjectPath }
    | { kind: 'symbol'; symbolId: SymbolId }
    | { kind: 'selection'; path: ProjectPath; range: Range; text: string }
    | { kind: 'moment'; momentId: string }
  >;
}

export type ToolKind =
  'read' | 'edit' | 'delete' | 'move' | 'search' | 'run' | 'think' | 'fetch' | 'note' | 'other';

/** One entry in a conversation. Updates replace the entry with the same id. */
export type ChatItem =
  | { id: string; at: IsoTime; type: 'you'; input: PromptInput }
  | { id: string; at: IsoTime; type: 'agent'; text: string; streaming: boolean }
  | { id: string; at: IsoTime; type: 'thought'; text: string; streaming: boolean }
  | {
      id: string;
      at: IsoTime;
      type: 'tool';
      kind: ToolKind;
      title: string;
      status: 'waiting' | 'running' | 'done' | 'failed';
      places: Array<{ path: ProjectPath; line?: number }>;
      edits: Array<{ path: ProjectPath; before: string | null; after: string }>;
      output?: string;
      endedAt?: IsoTime;
    }
  | {
      id: string;
      at: IsoTime;
      type: 'plan';
      steps: Array<{ text: string; status: 'todo' | 'doing' | 'done' }>;
    }
  | {
      id: string;
      at: IsoTime;
      type: 'ask';
      title: string;
      detail?: string;
      toolId?: string;
      risk: 'low' | 'high';
      options: Array<{ id: string; label: string; meaning: 'allow' | 'always' | 'deny' }>;
      answer?: string;
    }
  | {
      id: string;
      at: IsoTime;
      type: 'turn-end';
      reason: 'done' | 'stopped' | 'limit' | 'refused' | 'failed';
      momentId?: string;
      message?: string;
      usage?: { input: number; output: number; costUsd?: number };
    };

/** The exact thing an agent is on right now. Drives "Watch your agent build". */
export interface Focus {
  sessionId: string;
  agentId: string;
  at: IsoTime;
  doing: ToolKind;
  title: string;
  path?: ProjectPath;
  range?: Range;
  symbolId?: SymbolId;
  /** File text as the agent is writing it, when the agent streams it. */
  draft?: string;
}

export interface SwarmMember {
  agentId: string;
  sessionId?: string;
  /** This member's part of the job. */
  brief: string;
  /** Folders or files it should stay in. Empty means anywhere. */
  area: ProjectPath[];
}
export interface Swarm {
  id: string;
  goal: string;
  members: SwarmMember[];
  workspace: 'shared' | 'own-copy';
  status: 'planning' | 'working' | 'merging' | 'done' | 'stopped';
  startedAt: IsoTime;
  /** Places where two members changed the same thing. */
  overlaps: Array<{
    path: ProjectPath;
    symbolId?: SymbolId;
    sessionIds: string[];
    settled: boolean;
  }>;
}

export interface ConnectInput {
  kind: AgentKind;
  name?: string;
  auth: ConnectedAgent['auth'];
  provider?: string;
  address?: string;
  model?: string;
  /** Goes straight to the system's secure storage and is never sent back. */
  key?: string;
  /** Sets up a separate sign-in for a second account of the same kind. */
  separateProfile?: boolean;
}

export interface AgentsApi {
  catalog(): Promise<AgentKindInfo[]>;
  detect(kind?: AgentKind): Promise<Detected[]>;
  connected(): Promise<ConnectedAgent[]>;
  connect(input: ConnectInput): Promise<ConnectedAgent>;
  /** Starts it, says hello and stops. Tells the person whether it will work. */
  check(agentId: string): Promise<{
    ok: boolean;
    message: string;
    hint?: string;
    /** What would put it right, so the screen can offer it. */
    fix?: 'sign-in' | 'install' | 'key';
  }>;
  update(
    agentId: string,
    patch: Partial<Pick<ConnectedAgent, 'name' | 'color' | 'model' | 'address'>> & { key?: string },
  ): Promise<ConnectedAgent>;
  disconnect(agentId: string): Promise<void>;
  /** Models a key can use, read from the provider. */
  models(agentId: string): Promise<Array<{ id: string; name: string }>>;
  /** Opens a terminal that runs the program's own sign-in. Resolves with the terminal's id. */
  signIn(agentId: string): Promise<{ terminalId: string }>;

  sessions(): Promise<AgentSession[]>;
  start(input: { agentId: string; title?: string }): Promise<AgentSession>;
  transcript(sessionId: string): Promise<ChatItem[]>;
  send(sessionId: string, input: PromptInput): Promise<void>;
  stop(sessionId: string): Promise<void>;
  answer(sessionId: string, askId: string, optionId: string): Promise<void>;
  setMode(sessionId: string, mode: string): Promise<void>;
  setModel(sessionId: string, model: string): Promise<void>;
  rename(sessionId: string, title: string): Promise<void>;
  end(sessionId: string): Promise<void>;

  swarms(): Promise<Swarm[]>;
  startSwarm(input: { goal: string; members: SwarmMember[]; workspace: Swarm['workspace'] }): Promise<Swarm>;
  stopSwarm(id: string): Promise<void>;
  /** For own copies: brings one member's work into the project as one moment. */
  mergeMember(
    swarmId: string,
    sessionId: string,
  ): Promise<{
    merged: ProjectPath[];
    conflicts: ProjectPath[];
  }>;
}
export interface AgentsEvents {
  'agents:connected-changed': ConnectedAgent[];
  'agents:session': AgentSession;
  'agents:session-ended': { id: string };
  /** Batched: at most one event per session about every 30 ms. */
  'agents:items': { sessionId: string; items: ChatItem[] };
  'agents:focus': Focus | { sessionId: string; agentId: string; idle: true };
  'agents:swarm': Swarm;
}
