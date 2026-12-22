import type { AppErrorShape, IsoTime } from './common';

export interface Project {
  /** Stable for one folder on this computer. */
  id: string;
  name: string;
  /** Absolute path in the form the system uses. */
  root: string;
  openedAt: IsoTime;
  fileCount: number;
  /** The practice project that comes with the app. */
  isSample: boolean;
}

export interface RecentProject {
  id: string;
  name: string;
  root: string;
  lastOpenedAt: IsoTime;
  fileCount: number;
  isSample: boolean;
  /** False when the folder was moved or deleted. */
  exists: boolean;
  /** Why it isn't there: the folder is gone, or its whole drive isn't connected. */
  missing?: 'folder' | 'drive';
  pinned: boolean;
}

/** What the person is picking a folder for. It changes the words on the picker. */
export type PickFor =
  /** Open it as a project. */
  | 'open'
  /** Make a new project inside it. */
  | 'new'
  /** Say where a project went. */
  | 'find';

export interface OpenOptions {
  /** The person said yes to opening a whole drive, their home folder or something as big. */
  force?: boolean;
}

export interface ProjectsApi {
  current(): Promise<Project | null>;
  recent(): Promise<RecentProject[]>;
  /** Shows the folder picker. Null when the person cancels. */
  pickFolder(pickFor?: PickFor): Promise<string | null>;
  /**
   * Fails with `too-broad` for a whole drive, the home folder and the like. Ask the person, then
   * call again with `force`. Other codes: `no-folder`, `no-access`, `offline`, `path-too-long`.
   */
  open(root: string, options?: OpenOptions): Promise<Project>;
  /** Makes an empty project folder and opens it. */
  create(input: { parent: string; name: string }): Promise<Project>;
  /** Where a new project would go if the person doesn't pick a place. */
  newProjectPlace(): Promise<string>;
  /** Copies the practice project into the documents folder, or reuses the copy there. */
  openSample(): Promise<Project>;
  close(): Promise<void>;
  /** Takes a project off the list. Never touches the folder. */
  forget(id: string): Promise<void>;
  pin(id: string, pinned: boolean): Promise<void>;
  /** Shows a project's folder in Windows Explorer. It doesn't have to be open. */
  show(id: string): Promise<void>;
  /** The folder moved: keeps the project's timeline and notes, and opens it in its new place. */
  relink(id: string, root: string): Promise<Project>;
}
export interface ProjectsEvents {
  'projects:opened': Project;
  'projects:closed': { id: string };
  'projects:recent-changed': RecentProject[];
  /** Something went wrong that nobody was waiting for an answer to. */
  'projects:trouble': AppErrorShape;
}
