import type { Actor, IsoTime, ProjectPath, SymbolId } from './common';

export type NoteKind = 'why' | 'how' | 'careful' | 'todo';

/** An answer under a note. */
export interface NoteReply {
  id: string;
  /** Markdown. */
  body: string;
  author: Actor;
  at: IsoTime;
}

export interface Note {
  id: string;
  /** What the note is about. Null symbolId means the whole file. */
  path: ProjectPath;
  symbolId: SymbolId | null;
  /** Name at the time of writing, to find the thing again when it's renamed or moved. */
  symbolName: string | null;
  kind: NoteKind;
  title: string;
  /** Markdown. */
  body: string;
  author: Actor;
  createdAt: IsoTime;
  updatedAt: IsoTime;
  /** The change this note was written with. */
  momentId?: string;
  /**
   * `fresh`: the code is as it was when the note was written.
   * `older`: the code changed since. `lost`: the thing isn't there anymore.
   */
  state: 'fresh' | 'older' | 'lost';
  done: boolean;
  /** Oldest first. */
  replies?: NoteReply[];
}

export interface NoteDraft {
  path: ProjectPath;
  symbolId?: SymbolId | null;
  kind?: NoteKind;
  title: string;
  body?: string;
}

export interface NotesApi {
  list(): Promise<Note[]>;
  add(draft: NoteDraft): Promise<Note>;
  edit(
    id: string,
    patch: Partial<Pick<Note, 'title' | 'body' | 'kind' | 'done' | 'symbolId' | 'path'>>,
  ): Promise<Note>;
  /** Answers under a note. */
  reply(id: string, body: string): Promise<Note>;
  remove(id: string): Promise<void>;
  /** Brings back a note that was just removed. */
  restore(id: string): Promise<Note>;
}
export interface NotesEvents {
  'notes:changed': { upserted: Note[]; removed: string[] };
}
