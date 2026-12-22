/** Real folders. The only code that touches the project's files on the desktop. */
import { randomBytes } from 'node:crypto';
import { promises as fs, lstat, readFile, realpath } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { isDevice, problemWithName, temporaryName } from '../../core/files/names';
import { type FileStat, type Folder, overtaken, sameBytes } from '../../core/platform';
import { AppError, baseName, PRODUCT, toProjectPath } from '../../shared';

/** `\\server\share`, also in the long spelling. `\\?\C:\` is this computer. */
const isFar = (place: string) => /^[\\/]{2}(?![?.][\\/](?!UNC[\\/]))/i.test(place);
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code ?? '';
const isMissing = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes(codeOf(error));
const isLocked = (error: unknown) => ['EPERM', 'EBUSY', 'EACCES'].includes(codeOf(error));

/** Files open at the same time. Windows runs out long before a big project does. */
const OPEN_AT_ONCE = 64;
/** How long a checked folder is trusted while reading. Writing always checks again. */
const TRUST = 2000;

/** What tests may replace: how Windows behaves can't be asked of another system. */
export interface DiskOptions {
  windows?: boolean;
  rename?: (from: string, to: string) => Promise<void>;
  /** The first pause before trying again, in milliseconds. It doubles every time. */
  pause?: number;
}

/** A real folder. Every path is checked to stay inside it, links included. */
export class DiskFolder implements Folder {
  readonly label: string;
  readonly root: string;
  private windows: boolean;
  private rename: (from: string, to: string) => Promise<void>;
  private pause: number;
  private trusted = new Map<string, number>();
  private open = 0;
  private waiting: Array<() => void> = [];

  constructor(root: string, options: DiskOptions = {}) {
    this.root = path.resolve(root);
    this.label = path.basename(this.root) || this.root;
    this.windows = options.windows ?? process.platform === 'win32';
    this.rename = options.rename ?? fs.rename;
    this.pause = options.pause ?? 20;
  }

  // Looking

  async stat(relative: string): Promise<FileStat | null> {
    const full = this.full(relative);
    try {
      const link = await fs.lstat(full);
      const isLink = link.isSymbolicLink();
      const follow = isLink && !(await this.leadsFar(full));
      const stat = follow ? await fs.stat(full).catch(() => link) : link;
      const kind = stat.isDirectory() ? 'folder' : 'file';
      const readonly = kind === 'file' && (stat.mode & 0o200) === 0;
      return {
        kind,
        size: stat.size,
        modifiedAt: stat.mtimeMs,
        isLink,
        ...(readonly ? { readonly } : {}),
      };
    } catch (error) {
      if (isMissing(error)) return null;
      throw this.explain(error, relative);
    }
  }
  async list(relative: string) {
    const full = this.full(relative);
    try {
      await this.mayRead(full, relative);
      const items = await this.patiently(() => fs.readdir(full, { withFileTypes: true }), 3);
      return await Promise.all(
        items.map(async (item) => {
          const isLink = item.isSymbolicLink();
          // Windows calls a linked folder a link, so what it leads to has to be looked up.
          const at = path.join(full, item.name);
          const isFolder = isLink
            ? !(await this.leadsFar(at)) &&
              (await fs.stat(at).then(
                (stat) => stat.isDirectory(),
                () => false,
              ))
            : item.isDirectory();
          return { name: item.name, kind: isFolder ? ('folder' as const) : ('file' as const), isLink };
        }),
      );
    } catch (error) {
      if (isMissing(error)) return [];
      throw this.explain(error, relative);
    }
  }
  async read(relative: string, most?: number): Promise<Uint8Array | null> {
    const full = this.full(relative);
    if (this.windows && isDevice(path.basename(full))) return null;
    if (this.open >= OPEN_AT_ONCE) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.open++;
    try {
      await this.mayRead(path.dirname(full), relative);
      const stat = await quickStat(full);
      if (stat.isSymbolicLink()) {
        if (await this.leadsFar(full)) throw this.leadsOut(relative);
        await this.mayRead(full, relative);
      }
      if (most !== undefined && stat.size > most) return null;
      return await this.patiently(() => quickRead(full));
    } catch (error) {
      if (isMissing(error) || codeOf(error) === 'EISDIR') return null;
      throw this.explain(error, relative);
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.open--;
    }
  }

  // Changing

  async write(relative: string, bytes: Uint8Array, over?: Uint8Array | null): Promise<void> {
    const full = await this.placeFor(relative, 'through');
    let temporary: string | null = null;
    try {
      const old = await fs.stat(full).catch(() => null);
      if (old?.isDirectory()) throw new AppError('is-folder', `${baseName(relative)} is a folder.`);
      if (old && (old.mode & 0o200) === 0) {
        throw new AppError(
          'read-only',
          `${baseName(relative)} is marked read-only.`,
          'Turn that off in its properties, then try again.',
        );
      }
      const folder = path.dirname(full);
      await fs.mkdir(folder, { recursive: true });
      const name = path.join(folder, temporaryName(randomBytes(6).toString('hex')));
      const handle = await fs.open(name, 'wx');
      temporary = name;
      try {
        await handle.writeFile(bytes);
        if (old && !this.windows) await handle.chmod(old.mode & 0o7777);
        await handle.sync();
      } finally {
        await handle.close();
      }
      // Getting everything onto the disk took a moment, and an agent may have used it.
      if (over !== undefined && !sameBytes(await this.now(full), over)) throw overtaken(relative);
      try {
        await this.patiently(() => this.rename(name, full));
      } catch (error) {
        // Some programs hold on to a file so that it can't be replaced, only written to. The complete
        // copy stays next to it until that worked.
        if (!old || !isLocked(error)) throw error;
        await this.overwrite(full, bytes).catch(() => {
          throw error;
        });
        await fs.rm(name, { force: true }).catch(() => {});
      }
      temporary = null;
      await this.settle(folder);
    } catch (error) {
      if (temporary) await fs.rm(temporary, { force: true }).catch(() => {});
      throw this.explain(error, relative);
    }
  }
  private async now(full: string): Promise<Uint8Array | null> {
    try {
      return await this.patiently(() => quickRead(full));
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }
  async append(relative: string, bytes: Uint8Array): Promise<void> {
    const full = await this.placeFor(relative, 'through');
    try {
      await fs.mkdir(path.dirname(full), { recursive: true });
      const handle = await this.patiently(() => fs.open(full, 'a'));
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (error) {
      throw this.explain(error, relative);
    }
  }
  async makeFolder(relative: string): Promise<void> {
    const full = await this.placeFor(relative, 'through');
    try {
      await fs.mkdir(full, { recursive: true });
    } catch (error) {
      throw this.explain(error, relative);
    }
  }
  async removeEmpty(relative: string): Promise<boolean> {
    if (toProjectPath(relative) === '') return false;
    const full = await this.placeFor(relative, 'itself');
    // The system itself refuses when a file came in at the last moment.
    return fs.rmdir(full).then(
      () => true,
      () => false,
    );
  }
  async move(from: string, to: string): Promise<void> {
    // A link is moved itself. What it leads to stays where it is.
    const source = await this.placeFor(from, 'itself');
    const target = await this.placeFor(to, 'itself');
    try {
      const [moving, there] = await Promise.all([identity(source), identity(target)]);
      if (moving === null) throw new AppError('no-file', `${baseName(from)} isn't there anymore.`);
      // When only the case of letters changes, Windows finds the file itself under its new name.
      if (there !== null && there !== moving) {
        throw new AppError('name-taken', `There's already something called ${baseName(to)} here.`);
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      await this.patiently(() => this.rename(source, target));
      if (there === null || source === target) return;
      // Some network drives say yes to a new mix of capitals and change nothing. A detour helps.
      const names = await fs.readdir(path.dirname(target));
      if (names.includes(path.basename(target))) return;
      const detour = path.join(path.dirname(target), temporaryName(randomBytes(6).toString('hex')));
      await this.patiently(() => this.rename(source, detour));
      await this.patiently(() => this.rename(detour, target));
    } catch (error) {
      throw this.explain(error, from);
    }
  }
  async remove(relative: string): Promise<void> {
    if (toProjectPath(relative) === '') {
      throw new AppError('no', `${PRODUCT.name} won't delete the project's own folder.`);
    }
    const full = await this.placeFor(relative, 'itself');
    try {
      await fs.rm(full, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    } catch (error) {
      throw this.explain(error, relative);
    }
  }

  // Staying inside

  private full(relative: string): string {
    return path.join(this.root, ...toProjectPath(relative).split('/'));
  }
  /** Where a change really lands. Refuses anything that a link would take out of the folder. */
  private async placeFor(relative: string, link: 'through' | 'itself'): Promise<string> {
    const full = this.full(relative);
    if (this.windows) this.checkNames(relative);
    let existing = link === 'through' ? full : path.dirname(full);
    for (;;) {
      try {
        const real = await realPath(existing);
        if (!(await this.contains(real))) throw this.leadsOut(relative);
        return existing === full ? real : full;
      } catch (error) {
        if (!isMissing(error)) throw this.explain(error, relative);
        // A link to something that isn't there: writing would make the file wherever it points.
        const dangling = await fs.lstat(existing).then(
          (stat) => stat.isSymbolicLink(),
          () => false,
        );
        if (dangling) throw this.leadsOut(relative);
        const parent = path.dirname(existing);
        if (parent === existing || existing === this.root) throw this.lost();
        existing = parent;
      }
    }
  }
  private async mayRead(full: string, relative: string): Promise<void> {
    const now = Date.now();
    if ((this.trusted.get(full) ?? 0) > now) return;
    if (!(await this.contains(await realPath(full)))) throw this.leadsOut(relative);
    if (this.trusted.size > 5000) this.trusted.clear();
    this.trusted.set(full, now + TRUST);
  }
  private async contains(real: string): Promise<boolean> {
    const root = await realPath(this.root);
    const [a, b] = this.windows ? [real.toLowerCase(), root.toLowerCase()] : [real, root];
    return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
  }
  /**
   * A link to another computer. Even asking what's there makes Windows offer the person's sign-in to
   * it, so a link in someone else's project isn't followed that far.
   */
  private async leadsFar(link: string): Promise<boolean> {
    if (!this.windows || isFar(this.root)) return false;
    return isFar(await fs.readlink(link).catch(() => ''));
  }
  /** `notes.txt:hidden` and `con.txt` don't mean files on Windows. */
  private checkNames(relative: string): void {
    for (const name of toProjectPath(relative).split('/')) {
      const problem = name === '' ? null : problemWithName(name);
      if (problem) throw new AppError('bad-name', problem);
    }
  }
  private leadsOut(relative: string): AppError {
    return new AppError(
      'outside-project',
      `${baseName(relative)} is a link that leads out of the project.`,
      `${PRODUCT.name} only reads and changes files inside it.`,
    );
  }
  private lost(): AppError {
    return new AppError('no-folder', `The folder ${this.label} isn't there anymore.`);
  }

  // Getting along with everyone else on the computer

  /** Windows locks a file while another program or a virus scanner reads it. That's often over soon. */
  private async patiently<T>(work: () => Promise<T>, tries = 6): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await work();
      } catch (error) {
        const worthWaiting = this.windows ? isLocked(error) : codeOf(error) === 'EBUSY';
        if (!worthWaiting || attempt >= tries) throw error;
        await new Promise((resolve) => setTimeout(resolve, this.pause * 2 ** attempt));
      }
    }
  }
  private async overwrite(full: string, bytes: Uint8Array): Promise<void> {
    const handle = await fs.open(full, 'r+');
    try {
      await handle.write(bytes, 0, bytes.length, 0);
      await handle.truncate(bytes.length);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
  /** Makes sure the new name survives a power cut too. Windows does that by itself. */
  private async settle(folder: string): Promise<void> {
    if (this.windows) return;
    const handle = await fs.open(folder, 'r').catch(() => null);
    await handle?.sync().catch(() => {});
    await handle?.close();
  }
  private explain(error: unknown, relative: string): unknown {
    if (error instanceof AppError) return error;
    const name = baseName(toProjectPath(relative)) || this.label;
    const made = (code: string, message: string, hint?: string) => {
      const known = new AppError(code, message, hint);
      known.cause = error;
      return known;
    };
    switch (codeOf(error)) {
      case 'EPERM':
      case 'EACCES':
      case 'EBUSY':
        return made(
          'locked',
          `${name} can't be changed right now.`,
          'Another program may have it open, or it may need other permissions.',
        );
      case 'ENOSPC':
      case 'EDQUOT':
        return made('disk-full', 'The disk is full.', 'Free some space and try again.');
      case 'EROFS':
        return made('read-only', `${name} is on a disk that can only be read.`);
      case 'ENAMETOOLONG':
        return made('bad-name', 'That name is too long.');
      case 'EXDEV':
        return made('other-disk', `${name} can't be moved to another disk from here.`);
      case 'EEXIST':
      case 'ENOTEMPTY':
        return made('name-taken', `There's already something called ${name} here.`);
      case 'ENOTDIR':
        return made('not-a-folder', 'Part of that path is a file, so nothing can go inside it.');
      case 'ELOOP':
        return made('link-loop', `${name} is a link that goes in circles.`);
      default:
        return error;
    }
  }
}

// Twice as quick as the ones in `fs.promises`, which counts when searching thousands of files.
const quickStat = promisify(lstat);
const quickRead = promisify(readFile);
const slowRealPath = promisify(realpath);
/** Some virtual drives can't answer the quick question, so there's a slower one. */
async function realPath(full: string): Promise<string> {
  try {
    return await fs.realpath(full);
  } catch (error) {
    if (isMissing(error) || codeOf(error) === 'ELOOP') throw error;
    return slowRealPath(full);
  }
}
/** The same for two names of one file. Null when there's nothing. */
async function identity(full: string): Promise<string | null> {
  try {
    const stat = await fs.lstat(full, { bigint: true });
    return `${stat.dev}:${stat.ino}`;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}
