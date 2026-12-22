/**
 * How core services talk to each other. A service gets these through its constructor and
 * never imports another service directly, so areas can be rewritten one at a time.
 */
import type {
  Actor,
  AgentFix,
  ChatItem,
  ConnectedAgent,
  Focus,
  Moment,
  Note,
  NoteDraft,
  ProjectGraph,
  ProjectPath,
  PromptInput,
  ToolKind,
} from '../shared';
import type { Folder } from './platform';

/** Written by whoever is about to change a file, read by whoever sees the file change. */
export interface Attribution {
  /** "The next change to this path in the coming moments is mine." */
  expect(path: ProjectPath, actor: Actor): void;
  /**
   * It didn't happen after all, or it's done, so whatever changes there next is somebody else's. With
   * an `actor`, only when nobody else said something about this path since.
   */
  forget(path: ProjectPath, actor?: Actor): void;
  /**
   * Falls back to the only agent running a command, then to `outside`. An agent that's working but
   * showed no sign that it did this is only mentioned: the person may be using another editor.
   */
  actorFor(path: ProjectPath): Actor;
  setWorking(sessionId: string, actor: Actor | null): void;
  /** A command this agent runs can change any file, without a word about which. */
  setRunning(sessionId: string, actor: Actor | null): void;
  /** Files this agent is changing in a step that goes on, however long that takes. */
  setWriting(sessionId: string, actor: Actor, paths: Iterable<ProjectPath>): void;
}

/** Implemented by the timeline. */
export interface ChangeLog {
  /**
   * Call right before writing over a file or removing it. Whatever is there that the timeline hasn't
   * heard about yet goes on it first, as the work of whoever did it, so nothing is written over unseen.
   */
  lookBefore(paths: ProjectPath[]): Promise<void>;
  /** Everything this session changes until `endTurn` lands in one moment. */
  beginTurn(input: { sessionId: string; actor: Actor; title: string; detail?: string }): Promise<void>;
  /** Call after the bytes are on disk. Same bytes as before means nothing is recorded. */
  record(paths: ProjectPath[], actor: Actor): Promise<Moment | null>;
  /** Null when the turn changed nothing. */
  endTurn(sessionId: string): Promise<Moment | null>;
}

export interface NoteBook {
  add(draft: NoteDraft, author: Actor, momentId?: string): Promise<Note>;
  list(): Promise<Note[]>;
}

export interface TurnResult {
  reason: Extract<ChatItem, { type: 'turn-end' }>['reason'];
  message?: string;
  hint?: string;
  fix?: AgentFix;
  usage?: Extract<ChatItem, { type: 'turn-end' }>['usage'];
}

export interface AskInput {
  title: string;
  detail?: string;
  toolId?: string;
  risk: 'low' | 'high';
  options: Extract<ChatItem, { type: 'ask' }>['options'];
  /**
   * What it wants to do, so the person's rules can be applied. Without this and without a
   * `toolId`, or with two or more "allow" options, it counts as a question and is always shown.
   */
  about?: {
    kind: ToolKind;
    /** Project paths, or absolute ones when it wants to leave the project. */
    paths?: string[];
    /** The exact command line. */
    command?: string;
    /** For the network: the address or host. */
    address?: string;
    /** Everything else about it, when the title doesn't say it all. "Always" then means just this. */
    exact?: string;
  };
}

/** What a driver may do while it runs one conversation. */
export interface DriverContext {
  sessionId: string;
  agent: ConnectedAgent;
  actor: Extract<Actor, { kind: 'agent' }>;
  /** The project, or this agent's own copy of it. */
  folder: Folder;
  /** Absolute path of that folder. Null in the browser preview. */
  root: string | null;
  isSample: boolean;
  /** The key for this agent, read at the moment it's needed. Never log it or store it. */
  key(): Promise<string | null>;
  /** Adds an entry to the conversation, or replaces the one with the same id. */
  say(item: ChatItem): void;
  focus(focus: Omit<Focus, 'sessionId' | 'agentId' | 'at'> | null): void;
  /** Applies the person's asking rules first, and only shows a question when they call for one. */
  ask(input: AskInput): Promise<string>;
  /** Writes a file as this agent: attribution, timeline and overlap checks included. */
  writeFile(path: ProjectPath, text: string): Promise<void>;
  removeFile(path: ProjectPath): Promise<void>;
  /** For programs that write to disk themselves: "I'm about to change this path". */
  willChange(path: ProjectPath): void;
  addNote(draft: NoteDraft): Promise<Note>;
  /** Every note in the project, so an agent can read what others left. */
  notes?(): Promise<Note[]>;
  graph(): Promise<ProjectGraph>;
  /**
   * What `remember` was last given in this conversation, for a program that can pick up where it
   * left off. Set `resumed` on the session when that worked, or it gets a short recap instead.
   */
  resume?: string;
  remember?(token: string): void;
  /** The model and mode it works with now: once at the start, and when the program changes them. */
  uses?(now: { model?: string; mode?: string }): void;
  /** What the settings say about notes. */
  wantsNotes(): 'always' | 'when-asked' | 'off';
}

export interface DriverSession {
  /** The program still knows the earlier conversation. */
  resumed?: boolean;
  /** It takes `PromptInput.pictures`. Without this the person can't send any. */
  pictures?: boolean;
  /** Resolves when the turn is over. Must settle soon after `stop()`. */
  send(input: PromptInput): Promise<TurnResult>;
  stop(): Promise<void>;
  close(): Promise<void>;
  models?: Array<{ id: string; name: string }>;
  modes?: Array<{ id: string; name: string; description?: string }>;
  setModel?(id: string): Promise<void>;
  setMode?(id: string): Promise<void>;
}

/** One way of talking to an agent. */
export interface AgentDriver {
  handles(agent: ConnectedAgent): boolean;
  start(context: DriverContext): Promise<DriverSession>;
  check(
    agent: ConnectedAgent,
    key: () => Promise<string | null>,
  ): Promise<{ ok: boolean; message: string; hint?: string; fix?: AgentFix }>;
  models?(
    agent: ConnectedAgent,
    key: () => Promise<string | null>,
  ): Promise<Array<{ id: string; name: string }>>;
}
