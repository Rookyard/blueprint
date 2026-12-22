/**
 * Finds out what changed on disk since the timeline last knew. It only looks: what to make of a
 * change, and whose it is, is up to the service.
 */
import type { FileEntry, ProjectPath } from '../../shared';
import { AppError, folderOf, isInside, joinPath, PRODUCT } from '../../shared';
import { type Folder, sha256 } from '../platform';
import { each, encodeLines, readLines } from './codec';
import type { Contents } from './contents';
import { type Change, isBig, type Journal, UNREAD } from './journal';

interface Seen {
  size: number;
  at: number;
  key: string;
}
export interface LookerOptions {
  files: () => Promise<ProjectPath[]>;
  entries?: (folder: ProjectPath) => Promise<FileEntry[]>;
  /** In bytes. Bigger files are noticed, not read. */
  biggest: () => number;
}

/** Whatever the settings say, the project's own git folder and our own are never followed or touched. */
const allowed = (path: ProjectPath) =>
  path !== '' && !isInside(path, PRODUCT.projectFolder) && !path.toLowerCase().split('/').includes('.git');

export class Looker {
  /** Size and time of every file when it was last read, to know which ones to read again. */
  private seen = new Map<ProjectPath, Seen>();
  /** Couldn't be read when they changed. */
  readonly unread = new Set<ProjectPath>();

  constructor(
    private folder: Folder,
    private data: Folder,
    private contents: Contents,
    private journal: () => Journal,
    private options: LookerOptions,
  ) {}

  /** Call after writing a file, so the next look reads it. */
  forget(path: ProjectPath) {
    this.seen.delete(path);
  }

  /**
   * Compares every file with what the timeline last knew. Size and time first: only files that may
   * have changed are read. New contents are kept before anything is returned. What a `halted` scan
   * returns is only part of it, so nobody may use that.
   */
  async scan(halted = () => false): Promise<Change[]> {
    const paths = (await this.options.files()).filter(allowed);
    if (paths.length === 0 && this.journal().tree.size > 0 && (await this.stat('')) === null) {
      // An unplugged drive isn't the same as deleting everything.
      throw new AppError('no-folder', "The project's folder isn't there right now.");
    }
    const packer = this.contents.packer();
    const found: Change[] = [];
    await each(paths, 24, async (path) => {
      if (halted()) return;
      const change = await this.look(path, (key, bytes) => packer.add(key, bytes));
      if (change) found.push(change);
    });
    await packer.finish();
    const visible = new Set(paths);
    const missing = [...this.journal().tree.keys()].filter((path) => !visible.has(path));
    const names = missing.length > 0 ? new Set(paths.map((path) => path.toLowerCase())) : new Set<string>();
    const lists = new Map<ProjectPath, Promise<Set<string>>>();
    await each(missing, 24, async (path) => {
      // Still there but ignored or hidden now: it isn't ours to follow anymore, and it isn't gone.
      const stat = await this.stat(path);
      const isGone =
        stat === null ||
        stat?.kind === 'folder' ||
        // Windows still finds `cart.ts` after it became `Cart.ts`. Believing that would put one file
        // on the timeline twice, and going back would remove it.
        (stat !== undefined && names.has(path.toLowerCase()) && !(await this.hasExactName(path, lists)));
      if (isGone) found.push([path, this.journal().now(path), null]);
    });
    return found.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }
  /** `undefined` when it can't be told right now. */
  async stat(path: ProjectPath) {
    try {
      return await this.folder.stat(path);
    } catch {
      return undefined;
    }
  }
  /** Null when the file is as the timeline knows it, or can't be read right now. */
  private async look(
    path: ProjectPath,
    keep: (key: string, bytes: Uint8Array) => Promise<unknown>,
  ): Promise<Change | null> {
    const before = this.journal().now(path);
    try {
      const stat = await this.folder.stat(path);
      // A link stays a link. Writing its old contents back would turn it into a copy.
      if (stat?.isLink) return null;
      if (stat && stat.kind === 'file') {
        const seen = this.seen.get(path);
        const same = seen && seen.size === stat.size && seen.at === stat.modifiedAt;
        if (same && seen.key === before && (isBig(before) || this.contents.has(seen.key))) return null;
        if (stat.size > this.options.biggest()) {
          const key = `!${stat.size}:${stat.modifiedAt}`;
          this.seen.set(path, { size: stat.size, at: stat.modifiedAt, key });
          return key === before ? null : [path, before, key];
        }
        const bytes = await this.folder.read(path);
        if (bytes) {
          const key = await sha256(bytes);
          if (!this.contents.has(key)) await keep(key, bytes);
          // A file written in the last moment could change again without its time moving.
          const settled = Date.now() - stat.modifiedAt > 2000 && bytes.length === stat.size;
          this.seen.set(path, { size: stat.size, at: settled ? stat.modifiedAt : -1, key });
          return key === before ? null : [path, before, key];
        }
      }
      this.seen.delete(path);
      const wasThere = before !== null && (before !== UNREAD || this.journal().tree.has(path));
      return wasThere ? [path, before, null] : null;
    } catch {
      // Locked or not allowed. Not knowing is not the same as gone.
      this.unread.add(path);
      return null;
    }
  }
  /** Asks whether a file on disk is one the project shows. Remembers folders while it's in use. */
  visibility() {
    const { entries } = this.options;
    const folders = new Map<ProjectPath, Promise<FileEntry[]>>();
    return async (path: ProjectPath): Promise<boolean> => {
      if (!entries) return true;
      const parts = path.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const at = parts.slice(0, i).join('/');
        const folder = folderOf(at);
        const list = folders.get(folder) ?? entries(folder);
        folders.set(folder, list);
        const entry = (await list).find((e) => e.path === at);
        if (!entry || entry.ignored) return false;
      }
      return true;
    };
  }
  /** The files behind these paths: folders opened up, ignored and hidden ones left out. */
  async filesAt(paths: Iterable<ProjectPath>): Promise<ProjectPath[]> {
    const files = new Set<ProjectPath>();
    const isVisible = this.visibility();
    const walk = async (folder: ProjectPath): Promise<void> => {
      for (const { name, kind, isLink } of await this.folder.list(folder)) {
        const path = joinPath(folder, name);
        if (!allowed(path)) continue;
        if (kind === 'file') files.add(path);
        else if (!isLink) await walk(path);
      }
    };
    for (const path of new Set(paths)) {
      if (!allowed(path)) continue;
      if (this.journal().tree.has(path)) {
        files.add(path);
        continue;
      }
      const stat = await this.stat(path);
      if (stat?.kind === 'file') {
        files.add(path);
        continue;
      }
      for (const known of this.journal().tree.keys()) if (known.startsWith(`${path}/`)) files.add(known);
      if (stat) await walk(path);
    }
    const result: ProjectPath[] = [];
    for (const path of files) {
      if (this.journal().tree.has(path) || (await isVisible(path))) result.push(path);
    }
    return this.withoutTwins(result);
  }
  /**
   * On Windows `Cart.ts` and `cart.ts` are the same file. After a rename that only changes letter
   * case both names seem to exist, and going back could then delete the one real file.
   */
  private async withoutTwins(paths: ProjectPath[]): Promise<ProjectPath[]> {
    const fresh = paths.filter((path) => !this.journal().tree.has(path));
    if (fresh.length === 0) return paths;
    const lower = new Map<string, ProjectPath>();
    for (const path of this.journal().tree.keys()) lower.set(path.toLowerCase(), path);
    const all = new Set(paths);
    for (const path of fresh) {
      const twin = lower.get(path.toLowerCase());
      if (twin && twin !== path) all.add(twin);
    }
    return [...all];
  }
  /** Whether a file has exactly this name, letter case included. */
  async hasExactName(
    path: ProjectPath,
    lists = new Map<ProjectPath, Promise<Set<string>>>(),
  ): Promise<boolean> {
    const parts = path.split('/');
    for (const [i, name] of parts.entries()) {
      const at = parts.slice(0, i).join('/');
      const names =
        lists.get(at) ?? this.folder.list(at).then((items) => new Set(items.map((item) => item.name)));
      lists.set(at, names);
      if (!(await names).has(name)) return false;
    }
    return true;
  }

  /** What changed on disk at these paths. New contents are kept. */
  async changesAt(paths: ProjectPath[]): Promise<Change[]> {
    const changes: Change[] = [];
    const packer = this.contents.packer();
    const many = paths.length > 12;
    await each(paths, 12, async (path) => {
      const change = await this.look(path, (key, bytes) =>
        many ? packer.add(key, bytes) : this.contents.keep(bytes),
      );
      if (change) changes.push(change);
    });
    await packer.finish();
    return this.withoutTwinNames(changes, paths);
  }
  /** Of two names that differ only in letter case, keeps what the disk really has. */
  private async withoutTwinNames(changes: Change[], paths: ProjectPath[]): Promise<Change[]> {
    const known = new Map<string, ProjectPath>();
    for (const path of paths) if (this.journal().tree.has(path)) known.set(path.toLowerCase(), path);
    const wrong = new Set<ProjectPath>();
    const gone: Change[] = [];
    for (const [path, before] of changes) {
      const twin = before === null ? known.get(path.toLowerCase()) : undefined;
      if (twin === undefined || twin === path) continue;
      if (!(await this.hasExactName(path))) wrong.add(path);
      else if (!changes.some((c) => c[0] === twin) && !(await this.hasExactName(twin))) {
        gone.push([twin, this.journal().now(twin), null]);
      }
    }
    for (const path of [...wrong, ...gone.map((c) => c[0])]) this.seen.delete(path);
    const order = new Map(paths.map((path, index) => [path, index]));
    return [...changes.filter((c) => !wrong.has(c[0])), ...gone].sort(
      (x, y) => (order.get(x[0]) ?? 0) - (order.get(y[0]) ?? 0),
    );
  }

  async load() {
    this.seen.clear();
    const bytes = await this.data.read('timeline/v1/seen').catch(() => null);
    const list = bytes ? (readLines(bytes).values[0] as Array<[string, number, number, string]>) : undefined;
    for (const [path, size, at, key] of list ?? []) this.seen.set(path, { size, at, key });
  }
  async save() {
    const list = [...this.seen].map(([path, { size, at, key }]) => [path, size, at, key]);
    await this.data.write('timeline/v1/seen', encodeLines([list])).catch(() => {});
  }
}
