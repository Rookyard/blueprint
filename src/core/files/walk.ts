/** Goes through a project's folders. Never follows a link to a folder, so it can't go in circles. */
import type { ProjectPath } from '../../shared';
import { joinPath } from '../../shared';
import { type Folder, toText } from '../platform';
import { IgnoreRules, RULES_FILE, type Scope } from './ignore';
import { compareNames, isTemporaryName } from './names';

export interface Found {
  path: ProjectPath;
  name: string;
  kind: 'file' | 'folder';
  isLink: boolean;
  ignored: boolean;
}

/** Enough to keep a disk busy without starving everything else that wants to read. */
const FOLDERS_AT_ONCE = 24;

export class Walker {
  readonly rules: IgnoreRules;
  /** Our own temporary files that were seen on the way. */
  readonly halfWritten = new Set<ProjectPath>();
  /** Folders that couldn't be opened the last time, so nobody knows what's in them. */
  readonly shut = new Set<ProjectPath>();
  constructor(
    private folder: Folder,
    hide: () => string[],
  ) {
    this.rules = new IgnoreRules(async (path) => {
      const bytes = await folder.read(path).catch(() => null);
      return bytes && toText(bytes);
    }, hide);
  }

  /** What's directly inside a folder: folders first, then by name. */
  async look(scope: Scope): Promise<Found[]> {
    const items = await this.folder.list(scope.folder);
    for (const { name, kind } of items) {
      if (kind === 'file' && isTemporaryName(name)) this.halfWritten.add(joinPath(scope.folder, name));
    }
    const found = items
      .filter((item) => !isTemporaryName(item.name))
      .map(({ name, kind, isLink }) => ({
        path: scope.folder === '' ? name : `${scope.folder}/${name}`,
        name,
        kind,
        isLink,
        ignored: this.rules.ignores(scope, name, kind === 'folder' && !isLink),
      }));
    return found.sort(
      (a, b) => Number(a.kind === 'file') - Number(b.kind === 'file') || compareNames(a.name, b.name),
    );
  }

  /** Every file and folder below `from` that isn't ignored, in the order the organizer shows them. */
  async everything(from: ProjectPath = ''): Promise<Found[]> {
    const free: Array<() => void> = [];
    let running = 0;
    const turn = async <T>(work: () => Promise<T>): Promise<T> => {
      if (running >= FOLDERS_AT_ONCE) await new Promise<void>((resolve) => free.push(resolve));
      else running++;
      try {
        return await work();
      } finally {
        const next = free.shift();
        if (next) next();
        else running--;
      }
    };
    const visit = async (scope: Scope): Promise<Found[]> => {
      if (scope.ignored) return [];
      this.shut.delete(scope.folder);
      const found = await turn(() => this.look(scope)).catch((error) => {
        // One folder that Windows keeps shut is no reason to refuse the whole project.
        if (scope.folder === '') throw error;
        this.shut.add(scope.folder);
        console.warn('[files] left out, because it cannot be opened:', scope.folder);
        return [];
      });
      const parts = await Promise.all(
        found.map(async (item) => {
          if (item.ignored) return [];
          if (item.kind === 'file' || item.isLink) return [item];
          const deeper = await turn(async () => {
            const rules = await this.folder.stat(`${item.path}/${RULES_FILE}`).catch(() => null);
            const has = rules !== null;
            return this.rules.enter(scope, item.name, has);
          });
          return [item, ...(await visit(deeper))];
        }),
      );
      return parts.flat();
    };
    return visit(await this.rules.inside(from));
  }
  /** Links are left out: what they lead to is already in the project, or isn't part of it. */
  async files(from: ProjectPath = ''): Promise<ProjectPath[]> {
    const found = await this.everything(from);
    return found.filter((item) => item.kind === 'file' && !item.isLink).map((item) => item.path);
  }
}
