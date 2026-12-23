/**
 * Notices what happens in the project's folder, whoever does it.
 *
 * The system only gives hints ("something about src/a.ts"), and sometimes loses some. So a hint is
 * never passed on as it is: this keeps a list of what was there, looks at the places hinted at, and
 * reports the difference. When hints were lost, it compares everything.
 *
 * On Windows and Mac one watch at the top covers the whole tree. That matters on Windows, where a
 * watch on a folder inside the project would stop everyone from renaming the folder above it.
 */
import { type BigIntStats, type FSWatcher, promises as fs, lstat, watch } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { RULES_FILE, type Scope } from '../../core/files/ignore';
import { isTemporaryName } from '../../core/files/names';
import { mapSome } from '../../core/files/pace';
import { Walker } from '../../core/files/walk';
import type { FileChange, ProjectPath } from '../../shared';
import { baseName, folderOf, isInside } from '../../shared';
import { DiskFolder } from './disk';

export type Seen = Omit<FileChange, 'actor'>;

/** Hints within this time are looked at together. */
const BATCH = 50;
/** A file written to this recently may be half done, so it gets another moment, but not forever. */
const FRESH = 25;
const POSTPONE = 8;
/** After losing hints, wait for things to calm down before comparing everything. */
const CALM = 250;
const CALM_AT_MOST = 1500;
/** So many hints at once are better answered by comparing everything. */
const TOO_MANY = 10_000;
/** How often to check that the project's folder is still there. Windows doesn't say when it goes. */
const PULSE = 4000;
const POLL = 3000;
const AT_ONCE = 48;

const quickStat = promisify(lstat);
/** Two spellings of one file: other capitals, or on a Mac an é written as one sign or as an e with an accent. */
const fold = (at: string) => at.normalize('NFC').toLowerCase();

/** Where hints come from. `null` means that some were lost. */
interface Source {
  /** For systems where each folder needs its own watch. */
  follow?(folder: ProjectPath): void;
  leave?(folder: ProjectPath): void;
  close(): void;
}
export type SourceMaker = (
  root: string,
  hint: (path: ProjectPath | null) => void,
  failed: (error: unknown) => void,
) => Source;
export interface WatchOptions {
  source?: SourceMaker;
  pulse?: number;
}

export async function watchFolder(
  root: string,
  hide: () => string[],
  report: (changes: Seen[]) => Promise<void>,
  options: WatchOptions = {},
): Promise<() => Promise<void>> {
  const watcher = new FolderWatcher(path.resolve(root), hide, report, options);
  await watcher.start();
  return () => watcher.stop();
}

interface Known {
  kind: 'file' | 'folder';
  /** -1 until it was looked at. */
  size: number;
  time: number;
  /** Windows gives files numbers too long for an ordinary one: rounded, neighbors would look the same. */
  id: bigint;
  /** When it was made. Linux gives a new folder the number of one that was just deleted. */
  born: number;
  /** Looked at only after the watch began, so an early change may be hidden in it. */
  late?: boolean;
}
const known = (stat: BigIntStats): Known => ({
  kind: stat.isDirectory() ? 'folder' : 'file',
  size: stat.isDirectory() ? 0 : Number(stat.size),
  time: Number(stat.mtimeNs) / 1e6,
  id: stat.ino,
  born: Number(stat.birthtimeNs) / 1e6,
});
const sameFolder = (a: Known, b: Known) => a.id === b.id && a.born === b.born;
const sameFile = (a: Known, b: Known) => a.size === b.size && a.time === b.time && a.id === b.id;

class FolderWatcher {
  private walker: Walker;
  private there = new Map<ProjectPath, Known>();
  /** The same paths by `fold`, to notice `cart.ts` becoming `Cart.ts`. */
  private folded = new Map<string, ProjectPath>();
  private scopes = new Map<ProjectPath, Scope>();
  private ignoredFolders = new Set<ProjectPath>();
  private hints = new Set<ProjectPath>();
  private postponed = new Map<ProjectPath, number>();
  private compare = false;
  private lostSince = 0;
  private lastCompare = 0;
  private source: Source | null = null;
  private rootId = 0n;
  private timer: NodeJS.Timeout | null = null;
  private pulse: NodeJS.Timeout | null = null;
  private poll: NodeJS.Timeout | null = null;
  private failures: number[] = [];
  private busy: Promise<void> | null = null;
  private folderGone = false;
  private stopped = false;
  private began = 0;

  constructor(
    private root: string,
    hide: () => string[],
    private report: (changes: Seen[]) => Promise<void>,
    private options: WatchOptions,
  ) {
    this.walker = new Walker(new DiskFolder(root), hide);
  }

  async start(): Promise<void> {
    this.began = Date.now();
    this.busy = (async () => {
      this.rootId = (await this.lookAtRoot()) ?? 0n;
      this.listen();
      for (const item of await this.gather('')) {
        this.remember(item.path, { kind: item.kind, size: -1, time: 0, id: 0n, born: 0 });
      }
    })();
    await this.busy;
    this.busy = null;
    this.beat();
    void this.lookAtTheRest();
    if (this.hints.size > 0 || this.compare) this.soon();
  }
  async stop(): Promise<void> {
    this.stopped = true;
    for (const timer of [this.timer, this.pulse, this.poll]) if (timer) clearTimeout(timer);
    this.source?.close();
    await this.busy?.catch(() => {});
  }

  // Hints

  private listen(): void {
    this.source?.close();
    this.source = null;
    const make = this.options.source ?? (process.platform === 'linux' ? eachFolder : wholeTree);
    try {
      this.source = make(this.root, this.hint, this.failed);
    } catch (error) {
      this.failed(error);
    }
  }
  private hint = (hinted: ProjectPath | null): void => {
    if (this.stopped || this.folderGone) return;
    if (hinted === null) {
      this.compare = true;
      this.lostSince ||= Date.now();
    } else {
      if (this.isLeftOut(hinted)) return;
      this.hints.add(hinted);
      if (this.hints.size > TOO_MANY) this.compare = true;
    }
    this.soon();
  };
  /** An install in `node_modules` gives tens of thousands of hints, so this has to be cheap. */
  private isLeftOut(hinted: ProjectPath): boolean {
    let end = hinted.indexOf('/');
    let start = 0;
    for (;;) {
      const at = end === -1 ? hinted : hinted.slice(0, end);
      const name = hinted.slice(start, end === -1 ? undefined : end);
      if (isTemporaryName(name) || this.walker.rules.hides(at, name, end !== -1)) return true;
      if (this.ignoredFolders.has(at) && end !== -1) return true;
      if (end === -1) return false;
      start = end + 1;
      end = hinted.indexOf('/', start);
    }
  }
  private soon(): void {
    if (this.stopped || this.busy) return;
    if (!this.compare) {
      this.timer ??= setTimeout(this.look, BATCH);
      return;
    }
    // Comparing everything waits for calm, longer after a slow one, so a big install stays cheap.
    if (this.timer) clearTimeout(this.timer);
    const waited = this.lostSince === 0 ? CALM_AT_MOST : Date.now() - this.lostSince;
    const calm = Math.max(CALM, this.lastCompare * 5);
    const wait = Math.max(BATCH, Math.min(calm, Math.max(CALM_AT_MOST, calm) - waited));
    this.timer = setTimeout(this.look, wait);
  }

  // Looking

  private look = (): void => {
    this.timer = null;
    if (this.stopped || this.busy) return;
    this.busy = this.lookNow()
      .catch((error) => console.error('[watch]', error))
      .finally(() => {
        this.busy = null;
        if (this.hints.size > 0 || this.compare) this.soon();
      });
  };
  private async lookNow(): Promise<void> {
    if (this.folderGone) return;
    let changes: Seen[];
    if (this.compare) {
      this.compare = false;
      this.lostSince = 0;
      this.hints.clear();
      this.postponed.clear();
      changes = await this.compareAll();
    } else {
      const paths = [...this.hints].sort();
      this.hints.clear();
      changes = await this.lookAt(paths);
    }
    await this.tell(changes);
  }
  private async tell(changes: Seen[]): Promise<void> {
    if (changes.length === 0 || this.stopped) return;
    // New rules change what counts, so the next look is at everything.
    if (changes.some((change) => baseName(change.path) === RULES_FILE)) this.compare = true;
    await this.report(changes);
  }

  private async lookAt(paths: ProjectPath[]): Promise<Seen[]> {
    const stats = await mapSome(paths, AT_ONCE, (at) => this.stat(at));
    if (stats.includes(null) && (await this.checkRoot())) return [];
    const result = new Changes();
    const before = new Set(paths.filter((at) => this.there.has(at)));
    for (const [i, at] of paths.entries()) {
      const stat = stats[i];
      if (stat) await this.meet(at, stat, result);
      else if (!this.waitsForNewName(at)) this.forget(at, result);
    }
    await this.findOldNames(new Set(paths.filter((at) => !before.has(at))), result);
    return result.list();
  }
  /** macOS can also tell that the old name is gone first. So there, what's gone is looked at once more. */
  private waitsForNewName(at: ProjectPath): boolean {
    if (process.platform !== 'darwin' || !this.there.has(at) || this.postponed.has(at)) return false;
    this.postponed.set(at, 1);
    this.hints.add(at);
    return true;
  }
  /** macOS can tell of a new name before the old one is known to be gone. Both belong in one story. */
  private async findOldNames(places: Set<ProjectPath>, result: Changes): Promise<void> {
    const arrived = new Map<bigint, Known>();
    for (const at of places) {
      const now = this.there.get(at);
      if (now && now.id !== 0n) arrived.set(now.id, now);
    }
    if (arrived.size === 0) return;
    for (const [at, old] of [...this.there]) {
      const now = arrived.get(old.id);
      if (!now || places.has(at) || now.kind !== old.kind || !this.there.has(at)) continue;
      if (!(await this.stat(at))) this.forget(at, result);
    }
  }
  private async meet(at: ProjectPath, stat: BigIntStats, result: Changes): Promise<void> {
    const folder = folderOf(at);
    if (folder !== '' && !this.scopes.has(folder)) {
      // Its folder is new too. Taking that in brings everything inside along.
      if (this.ignoredFolders.has(folder)) return;
      const above = await this.stat(folder);
      if (above?.isDirectory()) await this.meet(folder, above, result);
      return;
    }
    const scope = this.scopes.get(folder);
    if (!scope) return;
    const now = known(stat);
    const old = this.there.get(at);
    if (this.walker.rules.ignores(scope, baseName(at), now.kind === 'folder')) {
      if (now.kind === 'folder') this.ignoredFolders.add(at);
      return;
    }
    if (old && old.kind !== now.kind) this.forget(at, result);
    else if (old) {
      if (now.kind === 'folder') {
        if (old.id === 0n || sameFolder(old, now)) this.remember(at, now);
        else await this.compareUnder(at, now, result);
        return;
      }
      const hidden = old.size === -1 || (old.late && now.time >= this.began - 2000);
      if (!hidden && sameFile(old, now)) return;
      if (this.isFresh(at, now)) return;
      this.remember(at, now);
      result.changed(at);
      return;
    }
    if (now.kind === 'file' && this.isFresh(at, now)) return;
    if (!(await this.isSpelledSo(at, result))) return;
    this.remember(at, now);
    result.added(at, now);
    if (now.kind === 'folder') await this.takeIn(at, result);
  }
  /** True when the file is still being written. It's looked at again in the next batch. */
  private isFresh(at: ProjectPath, now: Known): boolean {
    const age = Date.now() - now.time;
    const times = this.postponed.get(at) ?? 0;
    if (age >= 0 && age < FRESH && times < POSTPONE) {
      this.postponed.set(at, times + 1);
      this.hints.add(at);
      return true;
    }
    this.postponed.delete(at);
    return false;
  }
  /**
   * Windows and macOS find a file under any mix of capitals, so only the folder knows its real name.
   * A hint that spells it another way is still about the file, so that one gets a look.
   */
  private async isSpelledSo(at: ProjectPath, result: Changes): Promise<boolean> {
    const twin = this.folded.get(fold(at));
    if (!twin || twin === at || folderOf(twin) !== folderOf(at)) return true;
    const names = await fs.readdir(this.full(folderOf(at))).catch(() => null);
    if (names === null) return true;
    if (!names.includes(baseName(twin))) this.forget(twin, result);
    else if (!names.includes(baseName(at))) this.hints.add(twin);
    return names.includes(baseName(at));
  }
  /** Everything inside a folder that just appeared. */
  private async takeIn(folder: ProjectPath, result: Changes): Promise<void> {
    const items = await this.gather(folder);
    const stats = await mapSome(items, AT_ONCE, (item) => this.stat(item.path));
    for (const [i, item] of items.entries()) {
      const stat = stats[i];
      if (!stat) continue;
      const now = known(stat);
      this.remember(item.path, now);
      result.added(item.path, now);
    }
  }
  /** A folder was swapped for another one with the same name. */
  private async compareUnder(folder: ProjectPath, now: Known, result: Changes): Promise<void> {
    this.source?.leave?.(folder);
    this.remember(folder, now);
    await this.compareWith(folder, result);
  }
  private async compareAll(): Promise<Seen[]> {
    if (await this.checkRoot()) return [];
    const started = Date.now();
    const result = new Changes();
    await this.compareWith('', result);
    this.lastCompare = Date.now() - started;
    return result.list();
  }
  private async compareWith(folder: ProjectPath, result: Changes): Promise<void> {
    const unreadable: ProjectPath[] = [];
    for (const at of this.ignoredFolders) if (isInside(at, folder)) this.ignoredFolders.delete(at);
    const items = await this.gather(folder, unreadable);
    const stats = await mapSome(items, AT_ONCE, (item) => this.stat(item.path));
    const found = new Set(items.map((item) => item.path));
    for (const at of [...this.there.keys()]) {
      if (at === folder || !isInside(at, folder) || found.has(at) || !this.there.has(at)) continue;
      if (unreadable.some((place) => isInside(at, place))) continue;
      // What is ignored now is still there. It only stops counting.
      const still = await this.stat(at);
      if (still && this.there.get(at)?.kind === known(still).kind) this.drop(at);
      else this.forget(at, result);
    }
    for (const [i, item] of items.entries()) {
      const stat = stats[i];
      if (!stat) continue;
      const now = known(stat);
      const old = this.there.get(item.path);
      this.remember(item.path, now);
      if (!old) result.added(item.path, now);
      else if (old.kind !== now.kind) {
        result.removed(item.path, old);
        result.added(item.path, now);
      } else if (now.kind === 'file') {
        const changed = old.size === -1 || old.late ? now.time >= this.began - 2000 : !sameFile(old, now);
        if (changed) result.changed(item.path);
      } else if (old.id !== 0n && !sameFolder(old, now)) {
        // The watch on it was for the folder that used to be here.
        this.source?.leave?.(item.path);
        this.source?.follow?.(item.path);
      }
    }
  }

  /** Goes through folders that aren't ignored, watching each before looking inside it. */
  private async gather(from: ProjectPath, unreadable: ProjectPath[] = []) {
    const { rules } = this.walker;
    const items: Array<{ path: ProjectPath; kind: 'file' | 'folder' }> = [];
    let level: Scope[] = [await rules.inside(from)];
    while (level.length > 0 && !this.stopped) {
      const next: Scope[] = [];
      const groups = await mapSome(level, AT_ONCE, async (scope) => {
        this.scopes.set(scope.folder, scope);
        this.source?.follow?.(scope.folder);
        const inside = await this.walker.look(scope).catch(() => {
          unreadable.push(scope.folder);
          return [];
        });
        const folders: Scope[] = [];
        for (const item of inside) {
          if (item.kind !== 'folder' || item.isLink) continue;
          if (item.ignored) this.ignoredFolders.add(item.path);
          else folders.push(await rules.enter(scope, item.name));
        }
        return { inside, folders };
      });
      for (const { inside, folders } of groups) {
        for (const { path: at, kind, isLink, ignored } of inside) {
          if (!ignored) items.push({ path: at, kind: isLink ? 'file' : kind });
        }
        next.push(...folders);
      }
      level = next;
    }
    return items;
  }
  /** Sizes and times of what was there at the start, filled in while everything else goes on. */
  private async lookAtTheRest(): Promise<void> {
    const paths = [...this.there].filter(([, item]) => item.size === -1).map(([at]) => at);
    await mapSome(paths, 8, async (at) => {
      if (this.stopped) return;
      const stat = await this.stat(at);
      if (stat && this.there.get(at)?.size === -1) this.remember(at, { ...known(stat), late: true });
    });
  }

  // Remembering

  private remember(at: ProjectPath, item: Known): void {
    this.there.set(at, item);
    this.folded.set(fold(at), at);
  }
  /** Gone, with everything that was in it. */
  private forget(at: ProjectPath, result: Changes): void {
    const old = this.there.get(at);
    this.postponed.delete(at);
    if (!old) return;
    result.removed(at, old);
    this.drop(at);
    if (old.kind !== 'folder') return;
    for (const [inside, item] of [...this.there]) {
      if (!inside.startsWith(`${at}/`)) continue;
      result.removed(inside, item);
      this.drop(inside);
    }
  }
  private drop(at: ProjectPath): void {
    const kind = this.there.get(at)?.kind;
    this.there.delete(at);
    if (this.folded.get(fold(at)) === at) this.folded.delete(fold(at));
    if (kind === 'folder') {
      this.scopes.delete(at);
      this.source?.leave?.(at);
    }
  }
  private full(at: ProjectPath): string {
    return path.join(this.root, ...at.split('/'));
  }
  private stat(at: ProjectPath): Promise<BigIntStats | null> {
    return quickStat(this.full(at), { bigint: true }).catch(() => null);
  }

  // Trouble

  /** Null when the folder isn't there. */
  private lookAtRoot(): Promise<bigint | null> {
    return fs.stat(this.root, { bigint: true }).then(
      (stat) => (stat.isDirectory() ? stat.ino : null),
      () => null,
    );
  }
  /** True when the project's folder is gone. Then nothing inside is reported as removed. */
  private async checkRoot(): Promise<boolean> {
    const id = await this.lookAtRoot();
    if (id === null) {
      if (!this.folderGone) {
        this.folderGone = true;
        this.source?.close();
        this.source = null;
        this.hints.clear();
        this.compare = false;
        if (!this.stopped) await this.report([{ path: '', type: 'removed', kind: 'folder' }]);
      }
      return true;
    }
    if (this.folderGone || id !== this.rootId) {
      const cameBack = this.folderGone;
      this.folderGone = false;
      this.rootId = id;
      this.listen();
      this.compare = true;
      if (cameBack && !this.stopped) await this.report([{ path: '', type: 'added', kind: 'folder' }]);
    }
    return false;
  }
  private beat(): void {
    if (this.stopped) return;
    this.pulse = setTimeout(async () => {
      await this.busy?.catch(() => {});
      await this.checkRoot().catch((error) => console.error('[watch]', error));
      if (this.compare) this.soon();
      this.beat();
    }, this.options.pulse ?? PULSE);
    this.pulse.unref();
  }
  private failed = (error: unknown): void => {
    if (this.stopped || this.folderGone) return;
    console.warn('[watch] The system stopped giving hints.', error);
    this.source?.close();
    this.source = null;
    const now = Date.now();
    this.failures = [...this.failures.filter((at) => now - at < 60_000), now];
    const full = ['ENOSPC', 'EMFILE', 'ENFILE'].includes((error as NodeJS.ErrnoException)?.code ?? '');
    if (!full && this.failures.length <= 3) {
      setTimeout(async () => {
        if (this.stopped || this.source || (await this.checkRoot()) || this.source) return;
        this.listen();
        this.compare = true;
        this.soon();
      }, 300).unref();
      return;
    }
    // Some network drives can't tell. Then the only way is to look every few seconds.
    if (this.poll) return;
    const again = () => {
      this.poll = setTimeout(
        () => {
          this.compare = true;
          this.soon();
          if (!this.stopped) again();
        },
        Math.max(POLL, this.lastCompare * 10),
      );
      this.poll.unref();
    };
    again();
  };
}

/** One entry per path, however often it was touched, and files that only moved find their old name. */
class Changes {
  private gone = new Map<ProjectPath, Known>();
  private came = new Map<ProjectPath, Known>();
  private touched = new Set<ProjectPath>();

  removed(at: ProjectPath, item: Known) {
    this.touched.delete(at);
    if (this.came.delete(at)) return;
    this.gone.set(at, item);
  }
  added(at: ProjectPath, item: Known) {
    if (this.gone.get(at)?.kind === item.kind) {
      this.gone.delete(at);
      if (item.kind === 'file') this.touched.add(at);
    } else this.came.set(at, item);
  }
  changed(at: ProjectPath) {
    if (!this.came.has(at)) this.touched.add(at);
  }
  list(): Seen[] {
    const byId = new Map<string, ProjectPath>();
    // Adding a file to a folder changes its time, so a folder goes by when it was made.
    const key = ({ kind, id, size, time, born }: Known) =>
      kind === 'folder' ? `${id}:${born}` : `${id}:${size}:${time}`;
    for (const [at, item] of this.gone) if (item.size !== -1) byId.set(key(item), at);
    return [
      ...[...this.gone].map(([at, { kind }]): Seen => ({ path: at, type: 'removed', kind })),
      ...[...this.came].map(([at, item]): Seen => {
        const from = byId.get(key(item));
        return { path: at, type: 'added', kind: item.kind, ...(from ? { from } : {}) };
      }),
      ...[...this.touched].map((at): Seen => ({ path: at, type: 'changed', kind: 'file' })),
    ];
  }
}

/** One watch at the top hears about the whole tree. */
const wholeTree: SourceMaker = (root, hint, failed) => {
  const watcher = watch(root, { recursive: true, persistent: false }, (_event, name) =>
    hint(name === null ? null : name.split(path.sep).join('/')),
  );
  watcher.on('error', failed);
  return { close: () => watcher.close() };
};
/** Linux has no such thing, so every folder that isn't ignored gets its own. */
const eachFolder: SourceMaker = (root, hint, failed) => {
  const watchers = new Map<ProjectPath, FSWatcher>();
  const leave = (folder: ProjectPath) => {
    watchers.get(folder)?.close();
    watchers.delete(folder);
  };
  return {
    follow(folder) {
      if (watchers.has(folder)) return;
      try {
        const watcher = watch(path.join(root, folder), { persistent: false }, (_event, name) =>
          hint(name === null ? null : folder === '' ? name : `${folder}/${name}`),
        );
        watcher.on('error', () => leave(folder));
        watchers.set(folder, watcher);
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (code !== 'ENOENT' && code !== 'ENOTDIR') failed(error);
      }
    },
    leave,
    close: () => {
      for (const folder of [...watchers.keys()]) leave(folder);
    },
  };
};
