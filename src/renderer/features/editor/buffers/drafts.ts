/**
 * Text that isn't saved yet, kept safe while the person types. If the app stops for any reason, it's
 * offered back the next time the file is opened. Kept by the browser engine in the app's own data folder.
 */
import type { ProjectPath } from '../../../../shared';

export interface Draft {
  projectId: string;
  path: ProjectPath;
  text: string;
  /** The saved text these edits were made on, to bring them together if the file changed since. */
  baseText: string;
  baseHash: string | null;
  /** ISO time of the last edit. */
  at: string;
  /** On its way to another name while the person is typing, so it isn't news to them. */
  moving?: boolean;
}
export interface DraftStore {
  read(projectId: string, path: ProjectPath): Promise<Draft | null>;
  write(draft: Draft): Promise<void>;
  remove(projectId: string, path: ProjectPath): Promise<void>;
  /** The files of a project that have one. */
  paths(projectId: string): Promise<ProjectPath[]>;
}

export class MemoryDrafts implements DraftStore {
  readonly kept = new Map<string, Draft>();
  async read(projectId: string, path: ProjectPath) {
    return this.kept.get(`${projectId}\n${path}`) ?? null;
  }
  async write(draft: Draft) {
    this.kept.set(`${draft.projectId}\n${draft.path}`, draft);
  }
  async remove(projectId: string, path: ProjectPath) {
    this.kept.delete(`${projectId}\n${path}`);
  }
  async paths(projectId: string) {
    return [...this.kept.values()].filter((d) => d.projectId === projectId).map((d) => d.path);
  }
}

const NAME = 'blueprint-drafts';
class DatabaseDrafts implements DraftStore {
  private opening: Promise<IDBDatabase> | null = null;

  private database(): Promise<IDBDatabase> {
    this.opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('drafts', { keyPath: ['projectId', 'path'] });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        this.opening = null;
        reject(request.error);
      };
    });
    return this.opening;
  }
  private async run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const database = await this.database();
    return new Promise((resolve, reject) => {
      const request = act(
        database.transaction('drafts', mode, { durability: 'relaxed' }).objectStore('drafts'),
      );
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async read(projectId: string, path: ProjectPath) {
    return (
      (await this.run('readonly', (s) => s.get([projectId, path]) as IDBRequest<Draft | undefined>)) ?? null
    );
  }
  async write(draft: Draft) {
    await this.run('readwrite', (s) => s.put(draft));
  }
  async remove(projectId: string, path: ProjectPath) {
    await this.run('readwrite', (s) => s.delete([projectId, path]));
  }
  async paths(projectId: string) {
    const all = IDBKeyRange.bound([projectId], [projectId, []]);
    const keys = await this.run('readonly', (s) => s.getAllKeys(all));
    return keys.map((key) => (key as [string, ProjectPath])[1]);
  }
}

export const drafts: { store: DraftStore } = {
  store: typeof indexedDB === 'undefined' ? new MemoryDrafts() : new DatabaseDrafts(),
};
