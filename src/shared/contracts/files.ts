import type { Actor, Position, ProjectPath, Range } from './common';

export interface FileEntry {
  path: ProjectPath;
  name: string;
  kind: 'file' | 'folder';
  size: number;
  modifiedAt: number;
  /** Matched by .gitignore or the hide list. */
  ignored: boolean;
  isLink: boolean;
}

export interface FileContent {
  path: ProjectPath;
  /** Null for binary files and files too big to edit. */
  text: string | null;
  reason?: 'binary' | 'too-big';
  /** sha-256 of the bytes on disk. Send it back when saving. Empty when the file is too big. */
  hash: string;
  size: number;
  eol: 'lf' | 'crlf';
  readonly: boolean;
  /** A `data:` address, for pictures the app can show. Their text is null. */
  picture?: string;
}

export type SaveResult =
  | { ok: true; hash: string }
  /** Someone else changed the file since it was read. Nothing was written. */
  | { ok: false; reason: 'changed-on-disk'; diskHash: string | null };

export interface FileChange {
  path: ProjectPath;
  type: 'added' | 'changed' | 'removed';
  kind: 'file' | 'folder';
  actor: Actor;
  /** With `added`: where it was before, when it was moved or renamed. */
  from?: ProjectPath;
  /** Left out by .gitignore or the hide list: not for the timeline or the blueprint. */
  ignored?: boolean;
}

export interface SearchQuery {
  text: string;
  regex?: boolean;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  include?: string;
  exclude?: string;
  limit?: number;
  /** Fills in what each match would become. Nothing is written. */
  replacement?: string;
}
export interface SearchHit {
  path: ProjectPath;
  range: Range;
  /** The whole line, trimmed to 300 characters around the match. */
  line: string;
  /** The column `line` starts at, when its beginning was trimmed. */
  from?: number;
  /** Set when the query has a replacement. */
  becomes?: string;
}

export interface ReplaceInput {
  query: SearchQuery & { replacement: string };
  /** The matches that were shown and not taken out, by where each one starts. */
  places: Array<{ path: ProjectPath; starts: Position[] }>;
}
export interface ReplaceResult {
  replaced: number;
  files: ProjectPath[];
  /** Files that weren't touched because they changed since the search, or couldn't be written. */
  skipped: Array<{ path: ProjectPath; reason: string }>;
}

export interface FilesApi {
  /** Direct children of a folder. '' is the project's root. Folders first, then by name. */
  list(folder: ProjectPath): Promise<FileEntry[]>;
  /** Every file that isn't hidden, for quick open. */
  all(): Promise<ProjectPath[]>;
  read(path: ProjectPath): Promise<FileContent>;
  /** Writes through a temporary file, so a crash never leaves half a file. */
  save(input: {
    path: ProjectPath;
    text: string;
    baseHash: string | null;
    eol?: 'lf' | 'crlf';
  }): Promise<SaveResult>;
  createFile(path: ProjectPath, text?: string): Promise<FileEntry>;
  createFolder(path: ProjectPath): Promise<FileEntry>;
  move(from: ProjectPath, to: ProjectPath): Promise<FileEntry>;
  /** Copies next to the original with a free name. */
  duplicate(path: ProjectPath): Promise<FileEntry>;
  /** Copies a file or folder into another folder, with a free name. */
  copy?(from: ProjectPath, into: ProjectPath): Promise<FileEntry>;
  /** Moves to the Recycle Bin. The timeline keeps a copy too. */
  trash(paths: ProjectPath[]): Promise<void>;
  /** A newer search ends an older one, which then fails with the code `search-replaced`. */
  search(query: SearchQuery): Promise<{ hits: SearchHit[]; more: boolean }>;
  /** Changes many files as one moment on the timeline. */
  replace?(input: ReplaceInput): Promise<ReplaceResult>;
}
export interface FilesEvents {
  /** Batched: at most one event about every 50 ms. */
  'files:changed': FileChange[];
}
