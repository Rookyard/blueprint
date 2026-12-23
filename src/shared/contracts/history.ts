import type { Actor, IsoTime, ProjectPath, SymbolId } from './common';

export interface TouchedSymbol {
  id: SymbolId;
  name: string;
  change: 'added' | 'changed' | 'removed';
}

export interface FileEdit {
  path: ProjectPath;
  /** Set when the file was moved. */
  from?: ProjectPath;
  change: 'added' | 'changed' | 'removed' | 'moved';
  /** Content keys in the store. Null when there was no file, or it was too big to keep. */
  before: string | null;
  after: string | null;
  plus: number;
  minus: number;
  binary: boolean;
  /** Listed only: too big to keep a copy, so it can't be brought back. */
  notKept?: boolean;
  symbols: TouchedSymbol[];
  /**
   * Set when someone else changed the same file in the middle of this moment. Each stretch is only
   * this moment's own work, and `plus`, `minus` and `symbols` above count only these.
   */
  runs?: Array<{ before: string | null; after: string | null; plus: number; minus: number }>;
}

export type MomentKind =
  /** The project as it was when it was first opened. */
  | 'start'
  | 'edit'
  /** Everything an agent did for one request. */
  | 'agent-turn'
  | 'outside'
  /** A copy made right before going back, so nothing is ever lost. */
  | 'safety'
  | 'went-back'
  /** Saved by hand with a name. */
  | 'checkpoint';

/** One stop on the timeline. */
export interface Moment {
  id: string;
  /** Counts up within a project. */
  seq: number;
  at: IsoTime;
  /** Set while edits are still being added to this moment. */
  open: boolean;
  kind: MomentKind;
  actor: Actor;
  title: string;
  /** What was asked for, or why, in full. */
  detail?: string;
  files: FileEdit[];
  sessionId?: string;
  /** For `went-back`: the moment that was returned to. */
  target?: string;
  /** For a `went-back` made by `undoOnly`: the moment whose change was taken out. */
  undid?: string;
  /** For a `went-back` that the app was stopped in the middle of. Some files went back, others didn't. */
  halfway?: boolean;
  /** Another program did it on the person's word: git switching branches, for example. */
  through?: 'git';
  label?: string;
  pinned: boolean;
}

export interface HistoryFilter {
  actor?: 'you' | 'agents' | 'outside' | { agentId: string };
  path?: ProjectPath;
  symbolId?: SymbolId;
  sessionId?: string;
  text?: string;
  pinnedOnly?: boolean;
}

export interface FileVersion {
  text: string | null;
  exists: boolean;
  binary: boolean;
}

/** What going back would do, worked out before anything is touched. */
export interface GoBackPlan {
  id: string;
  target: { momentId: string; side: 'after' | 'before' };
  scope: GoBackScope;
  files: Array<{
    path: ProjectPath;
    action: 'write' | 'remove' | 'create';
    plus: number;
    minus: number;
  }>;
  /** Hand edits made after that moment. They're kept in the safety copy, and the UI says so. */
  yourLaterEdits: Array<{ path: ProjectPath; momentId: string; at: IsoTime }>;
  /** Files that can't be brought back, for example because they were too big to keep. */
  skipped: Array<{ path: ProjectPath; reason: string }>;
}
export type GoBackScope =
  { kind: 'project' } | { kind: 'files'; paths: ProjectPath[] } | { kind: 'symbol'; symbolId: SymbolId };

/** Taking out one change while keeping everything that came after it. */
export type UndoResult =
  { ok: true; moment: Moment } | { ok: false; conflicts: Array<{ path: ProjectPath; reason: string }> };

export interface HistoryApi {
  /** Newest first. */
  list(input: {
    filter?: HistoryFilter;
    before?: number;
    limit?: number;
  }): Promise<{ moments: Moment[]; more: boolean }>;
  get(id: string): Promise<Moment | null>;
  /**
   * One file on either side of a moment. For a file this moment changed, that's right before its first
   * and right after its last change to it. `run` asks for one stretch of `FileEdit.runs`.
   */
  fileAt(momentId: string, path: ProjectPath, side: 'before' | 'after', run?: number): Promise<FileVersion>;
  /** The project's file list on either side of a moment. */
  treeAt(momentId: string, side: 'before' | 'after'): Promise<ProjectPath[]>;
  checkpoint(label: string): Promise<Moment>;
  pin(id: string, pinned: boolean, label?: string): Promise<Moment>;
  planGoBack(input: { momentId: string; side: 'after' | 'before'; scope: GoBackScope }): Promise<GoBackPlan>;
  /**
   * Makes a safety moment, then applies the plan. Refuses when files changed since the
   * plan was made (code `plan-outdated`), so the person never confirms one thing and gets another.
   * Refuses while an agent is working (code `agent-working`) unless `evenIfAgentsWork` is set.
   */
  goBack(planId: string, options?: { evenIfAgentsWork?: boolean }): Promise<Moment>;
  /** Takes out one moment's change, keeps everything after it. The same two refusals apply. */
  undoOnly(
    momentId: string,
    paths?: ProjectPath[],
    options?: { evenIfAgentsWork?: boolean },
  ): Promise<UndoResult>;
  storage(): Promise<{ bytes: number; moments: number; oldest: IsoTime | null }>;
  /** Tries again to write what the disk refused. False when it still refuses. */
  writeHeld(): Promise<boolean>;
  /** What's different between the project after one moment and after a later one. */
  compare?(earlier: string, later: string): Promise<FileEdit[]>;
  /** The points after which the project was exactly as the timeline knows it now. */
  likeNow?(): Promise<string[]>;
}
export interface HistoryEvents {
  /**
   * True: the disk doesn't take the timeline, so its newest part is only in memory. It keeps trying.
   * False: everything is on the disk again.
   */
  'history:held': boolean;
  /** How far going back is, when it takes a while. Null once it's over, however it ended. */
  'history:going': { done: number; total: number } | null;
  'history:added': Moment;
  'history:updated': Moment;
}
