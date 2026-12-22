import type { IsoTime } from './common';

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
  pinned: boolean;
}

export interface ProjectsApi {
  current(): Promise<Project | null>;
  recent(): Promise<RecentProject[]>;
  /** Shows the folder picker. Null when the person cancels. */
  pickFolder(): Promise<string | null>;
  open(root: string): Promise<Project>;
  /** Makes an empty project folder and opens it. */
  create(input: { parent: string; name: string }): Promise<Project>;
  /** Copies the practice project into the documents folder, or reuses the copy there. */
  openSample(): Promise<Project>;
  close(): Promise<void>;
  /** Takes a project off the list. Never touches the folder. */
  forget(id: string): Promise<void>;
  pin(id: string, pinned: boolean): Promise<void>;
}
export interface ProjectsEvents {
  'projects:opened': Project;
  'projects:closed': { id: string };
  'projects:recent-changed': RecentProject[];
}
