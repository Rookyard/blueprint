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
  /** Where it came from, when that's not a normal install. */
  from?: 'desktop-app' | 'picked';
  /**
   * The maker's own desktop app is on this computer. When `found` is false, `why` says what's missing:
   * it brought no program along, or the one it has is locked inside the app.
   */
  desktopApp?: { name: string; why?: 'no-program' | 'locked' };
  /** The folders it was looked for in, when it wasn't found. */
  looked?: string[];
  /** Linux systems inside Windows, by name. Nothing is looked for in there. */
  linux?: string[];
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

/** What would put a problem right, so a screen can offer it. */
export type AgentFix = 'sign-in' | 'install' | 'key';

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
  /** The project it works in. */
  projectId?: string;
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
  /** What the program says it works with, for when the person didn't pick anything. */
  uses?: { model?: string; mode?: string };
  problem?: { message: string; hint?: string; fix?: AgentFix };
  /** It can look at pictures sent along with a message. Known once its program runs. */
  pictures?: boolean;
  /** Messages written while it was busy. The next one goes out when the turn ends well. */
  queue?: Array<{ id: string; input: PromptInput }>;
}

/** A picture that goes along with a message, for agents that can look at one. */
export interface Picture {
  name: string;
  /** `image/png`, `image/jpeg`, `image/gif` or `image/webp`. */
  type: string;
  /** The bytes as base64. */
  data: string;
}
export interface PromptInput {
  text: string;
  /** Only given to agents whose session says `pictures`. */
  pictures?: Picture[];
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
  | {
      id: string;
      at: IsoTime;
      type: 'you';
      input: PromptInput;
      /** `app`: Blueprint wrote this one, for example to tell an agent about an overlap. */
      from?: 'you' | 'app';
      /** Everything the agent was given, when that was more than the message itself. */
      told?: string;
    }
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
      /** Set when `output` was shortened: how long all of it is. Ask `agents.output` for the rest. */
      outputLength?: number;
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
      /** What "always" would cover, in words: "Run npm test in this project". */
      always?: string;
      /** It leaves the project's folder. */
      outside?: boolean;
      /** The turn was stopped before the person answered. */
      dropped?: boolean;
    }
  | {
      id: string;
      at: IsoTime;
      type: 'turn-end';
      reason: 'done' | 'stopped' | 'limit' | 'refused' | 'failed';
      momentId?: string;
      message?: string;
      /** What to do about it, in words, and with a button when there's one for it. */
      hint?: string;
      fix?: AgentFix;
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
  /** Where this member is. Missing in what you send to `startSwarm`. */
  state?: 'waiting' | 'working' | 'done' | 'limit' | 'failed' | 'stopped';
  /** What went wrong, in words. */
  problem?: string;
  /** Files it changed so far. */
  changed?: ProjectPath[];
  /** For own copies: what already came into the project, and what couldn't. */
  merged?: ProjectPath[];
  conflicts?: ProjectPath[];
  momentId?: string;
}
/** A place in a conversation where some words were said. */
export interface ChatHit {
  sessionId: string;
  itemId: string;
  at: IsoTime;
  /** The words around the match, on one line. `from` and `to` mark the match in it. */
  line: string;
  from: number;
  to: number;
}
/** A yes the person gave for good: one agent, one exact kind of thing, in one project. */
export interface Allowance {
  id: string;
  agentId: string;
  label: string;
  at: IsoTime;
}
/** What copying the project for each agent would mean, worked out before anything is copied. */
export interface CopyPlan {
  files: number;
  bytes: number;
  /** Probably private, such as `.env`. Only copied when the person says so. */
  leftOut: ProjectPath[];
}
/** One file two sides changed in ways that don't fit together. */
export interface Conflict {
  path: ProjectPath;
  /** Null means the file was removed, or isn't text. */
  project: string | null;
  agent: string | null;
}
export interface Swarm {
  id: string;
  goal: string;
  members: SwarmMember[];
  workspace: 'shared' | 'own-copy';
  status: 'planning' | 'working' | 'merging' | 'done' | 'stopped';
  startedAt: IsoTime;
  /** The named point on the timeline from right before it started. */
  momentId?: string;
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
    fix?: AgentFix;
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
  /** Runs the maker's own install command from the catalog in a terminal, which ends when it's done. */
  install(kind: AgentKind): Promise<{ terminalId: string }>;
  /**
   * Lets the person point at the program. It's started once to see whether it's the right one, and
   * remembered for this kind. Null when they changed their mind.
   */
  pickProgram(kind: AgentKind): Promise<Detected | null>;
  /** Forgets the program that was picked and looks for one again. */
  forgetProgram(kind: AgentKind): Promise<Detected>;

  sessions(): Promise<AgentSession[]>;
  start(input: { agentId: string; title?: string; model?: string; mode?: string }): Promise<AgentSession>;
  transcript(sessionId: string): Promise<ChatItem[]>;
  send(sessionId: string, input: PromptInput): Promise<void>;
  stop(sessionId: string): Promise<void>;
  /** Asks for the last request again, for example after a network problem. */
  retry(sessionId: string): Promise<void>;
  /** Takes a waiting message back before it's sent. */
  unqueue(sessionId: string, queuedId: string): Promise<void>;
  /** Sends what's waiting, after a stop held it back. */
  sendQueued(sessionId: string): Promise<void>;
  /** Finds words in every conversation of this project, newest conversations first. */
  find(text: string): Promise<ChatHit[]>;
  /** All of a step's output, when the conversation only shows part of it. */
  output(sessionId: string, itemId: string): Promise<string>;
  /** Things the person said yes to for good in this project. */
  allowances(): Promise<Allowance[]>;
  takeBack(allowanceId: string): Promise<void>;
  answer(sessionId: string, askId: string, optionId: string): Promise<void>;
  setMode(sessionId: string, mode: string): Promise<void>;
  setModel(sessionId: string, model: string): Promise<void>;
  rename(sessionId: string, title: string): Promise<void>;
  /** Closes the program and takes the conversation off the list for good. Its changes stay. */
  end(sessionId: string): Promise<void>;

  swarms(): Promise<Swarm[]>;
  startSwarm(input: {
    goal: string;
    members: SwarmMember[];
    workspace: Swarm['workspace'];
    /** Files from `CopyPlan.leftOut` the person wants in the copies too. */
    alsoCopy?: ProjectPath[];
  }): Promise<Swarm>;
  stopSwarm(id: string): Promise<void>;
  /** Takes a finished swarm off the screen and clears its copies. */
  clearSwarm(id: string): Promise<void>;
  /** One agent proposes who does what. Nothing starts and no file changes. */
  suggestSplit(input: {
    agentId: string;
    goal: string;
    parts: number;
  }): Promise<Array<{ brief: string; area: ProjectPath[] }>>;
  planCopy(): Promise<CopyPlan>;
  settleOverlap(swarmId: string, path: ProjectPath, symbolId?: SymbolId): Promise<void>;
  conflict(swarmId: string, sessionId: string, path: ProjectPath): Promise<Conflict>;
  /**
   * Keeps the project's version, puts the agent's in its place (the timeline keeps both), or
   * gives the agent both versions to put together.
   */
  settleConflict(
    swarmId: string,
    sessionId: string,
    path: ProjectPath,
    keep: 'project' | 'agent' | 'ask',
  ): Promise<void>;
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
  'agents:swarm-cleared': { id: string };
}
