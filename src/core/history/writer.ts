/**
 * Changes files for going back, and nothing else ever does. First every present version is made
 * sure to be on disk and readable. Every write checks that the file is still what the person was
 * shown. If one fails, everything written so far is put back.
 */
import type { Actor, ProjectPath } from '../../shared';
import { AppError, baseName, folderOf, joinPath } from '../../shared';
import { type Folder, sha256 } from '../platform';
import type { Attribution } from '../ports';
import { each } from './codec';
import type { Contents } from './contents';
import type { Key } from './journal';
import type { Looker } from './looker';

/** One file to be changed. The goal's contents are already kept. */
export interface Op {
  path: ProjectPath;
  now: Key;
  goal: Key;
}
const you: Actor = { kind: 'you' };
const AT_ONCE = 8;

export class Writer {
  /** Contents at hand, so a small change needs no second read. */
  private goals = new Map<string, Uint8Array>();
  /** Folders that are spelled the way they should be. */
  private spelled = new Map<ProjectPath, Promise<void>>();

  constructor(
    private folder: Folder,
    private contents: Contents,
    private looker: Looker,
    private attribution?: Attribution,
  ) {}

  /** Changes nothing in the project. After this, whatever is overwritten can be brought back. */
  async secure(ops: Op[], ready = () => {}): Promise<void> {
    await each(ops, AT_ONCE, async (op) => {
      ready();
      const disk = await this.check(op);
      if (disk && op.now) await this.contents.secure(op.now, disk);
      if (op.goal === null) return;
      const bytes = await this.contents.read(op.goal);
      if (!bytes) {
        throw new AppError(
          'copy-damaged',
          `The saved copy of ${baseName(op.path)} is damaged, so nothing was changed.`,
        );
      }
      await this.contents.secure(op.goal, bytes);
      if (ops.length <= 200) this.goals.set(op.goal, bytes);
    });
    await this.contents.settle();
  }

  async write(ops: Op[], ready = () => {}): Promise<void> {
    const done: Op[] = [];
    try {
      for (const group of inSafeOrder(ops)) {
        await each(group, AT_ONCE, async (op) => {
          const disk = await this.check(op);
          done.push(op);
          await this.put(op.path, op.goal, disk);
          ready();
        });
      }
      await this.leaveNoShells(ops);
    } catch (error) {
      console.warn('[timeline] going back stopped, putting everything back', error);
      const stuck = await this.putBack(done);
      if (stuck.length > 0) {
        const names = stuck.slice(0, 3).map(baseName).join(', ');
        const more = stuck.length > 3 ? ` and ${stuck.length - 3} more` : '';
        throw new AppError(
          'stopped-halfway',
          `Going back stopped halfway, and ${names}${more} couldn't be put back.`,
          'Nothing is lost: go back to "Saved before going back", at the top of the timeline.',
        );
      }
      if (isOutdated(error)) throw error;
      throw new AppError(
        'write-failed',
        "One of the files couldn't be changed, so everything was put back as it was.",
        'Close programs that may be using the files, then try again.',
      );
    }
  }
  /** Returns the files that couldn't be. */
  private async putBack(done: Op[]): Promise<ProjectPath[]> {
    const stuck: ProjectPath[] = [];
    for (const op of done.reverse()) {
      try {
        const disk = await this.read(op);
        const key = disk ? await sha256(disk) : null;
        if (key === op.now) continue;
        // Somebody else wrote here in the meantime. Theirs is newer than ours, so it stays.
        if (key !== op.goal && key !== null) continue;
        await this.put(op.path, op.now, disk);
      } catch (error) {
        if (!isOutdated(error)) stuck.push(op.path);
      }
    }
    return stuck;
  }

  /** `over` is what's there right now. When that turns out not to be true, nothing is written. */
  private async put(path: ProjectPath, key: Key, over: Uint8Array | null) {
    this.attribution?.expect(path, you);
    this.looker.forget(path);
    if (key === null) return this.folder.remove(path);
    const bytes = this.goals.get(key) ?? (await this.contents.read(key));
    if (!bytes) throw new Error(`No contents for ${path}`);
    await this.makeWay(path);
    await this.spell(folderOf(path));
    await this.folder.write(path, bytes, over).catch((error) => {
      this.attribution?.forget(path);
      throw error instanceof AppError && error.code === 'changed-on-disk' ? outdated() : error;
    });
  }
  /**
   * On Windows a file for `src` ends up in `Src` when that's there. Once everything in it has left,
   * the folder goes too, so it's made again with the letters it had.
   */
  private spell(path: ProjectPath): Promise<void> {
    if (path === '') return Promise.resolve();
    const known = this.spelled.get(path);
    if (known) return known;
    const work = this.spell(folderOf(path)).then(async () => {
      if ((await this.folder.stat(path))?.kind !== 'folder' || (await this.looker.hasExactName(path))) return;
      await this.clear(path);
    });
    this.spelled.set(path, work);
    return work;
  }
  /** The file as it is now, or a refusal when it isn't what the person was shown. */
  private async check(op: Op): Promise<Uint8Array | null> {
    const disk = await this.read(op);
    if ((disk ? await sha256(disk) : null) !== op.now) throw outdated();
    return disk;
  }
  /** What's at a path under exactly that name. A new name for the same file isn't taken yet. */
  private async read(op: Op): Promise<Uint8Array | null> {
    const bytes = await this.folder.read(op.path);
    return bytes && op.now === null && !(await this.looker.hasExactName(op.path)) ? null : bytes;
  }
  /** An empty folder can sit where a file has to go. One with anything in it is never touched. */
  private async makeWay(path: ProjectPath) {
    const stat = await this.folder.stat(path);
    if (stat?.kind !== 'folder') return;
    if (!(await this.clear(path))) throw new Error(`There's a folder with files at ${path}`);
  }
  /** Takes a folder away when there's nothing in it but other empty folders. False when it stays. */
  private async clear(folder: ProjectPath): Promise<boolean> {
    // Looked through completely before the first one goes.
    const all = [folder];
    for (const at of all) {
      for (const item of await this.folder.list(at)) {
        if (item.kind === 'file' || item.isLink) return false;
        all.push(joinPath(at, item.name));
      }
    }
    // The deepest come last, so they go first.
    for (const at of all.reverse()) if (!(await this.folder.removeEmpty(at))) return false;
    return true;
  }
  /** Folders that only held files that went away go with them, like git does it. */
  private async leaveNoShells(ops: Op[]) {
    for (const op of ops) {
      if (op.goal !== null) continue;
      for (let at = folderOf(op.path); at !== ''; at = folderOf(at)) {
        if (!(await this.folder.removeEmpty(at).catch(() => false))) break;
      }
    }
  }
}

const isOutdated = (error: unknown) => error instanceof AppError && error.code === 'plan-outdated';
export const outdated = () =>
  new AppError('plan-outdated', 'The project changed since you looked.', 'Look again and confirm.');

/**
 * Files that would be in the way of others go first: `Cart.ts` before `cart.ts`, a file before the
 * folder that takes its name. Then everything that's written, and the other removals last, so there's
 * never less on disk than there has to be.
 */
function inSafeOrder(ops: Op[]): Op[][] {
  const written = ops.filter((op) => op.goal !== null);
  const names = new Set<string>();
  for (const { path } of written) {
    const parts = path.toLowerCase().split('/');
    for (let i = 1; i <= parts.length; i++) names.add(parts.slice(0, i).join('/'));
  }
  const files = new Set(written.map((op) => op.path.toLowerCase()));
  const inTheWay = (op: Op) => {
    const path = op.path.toLowerCase();
    if (names.has(path)) return true;
    const parts = path.split('/');
    return parts.some((_, i) => i > 0 && files.has(parts.slice(0, i).join('/')));
  };
  const removed = ops.filter((op) => op.goal === null);
  return [removed.filter(inTheWay), written, removed.filter((op) => !inTheWay(op))];
}
