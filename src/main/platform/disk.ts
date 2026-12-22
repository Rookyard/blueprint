import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { FileStat, Folder } from '../../core/platform';
import { AppError, toProjectPath } from '../../shared';

const missing = (error: unknown) =>
  ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');

/** Windows briefly locks files that antivirus or another program is reading. Try again. */
async function patiently<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(code) || attempt >= 6) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** attempt));
    }
  }
}

/** A real folder. Every path is checked to stay inside it, links included. */
export class DiskFolder implements Folder {
  readonly label: string;
  constructor(readonly root: string) {
    this.label = path.basename(root);
  }

  private full(relative: string): string {
    return path.join(this.root, ...toProjectPath(relative).split('/'));
  }
  /** Refuses to write through a link that points out of the folder. */
  private async guard(relative: string): Promise<string> {
    const full = this.full(relative);
    const rootReal = await fs.realpath(this.root);
    let parent = path.dirname(full);
    for (;;) {
      try {
        const real = await fs.realpath(parent);
        if (real !== rootReal && !real.startsWith(rootReal + path.sep)) {
          throw new AppError('outside-project', `"${relative}" leads out of the project.`);
        }
        return full;
      } catch (error) {
        if (!missing(error)) throw error;
        parent = path.dirname(parent);
      }
    }
  }

  async stat(relative: string): Promise<FileStat | null> {
    try {
      const link = await fs.lstat(this.full(relative));
      const stat = link.isSymbolicLink() ? await fs.stat(this.full(relative)) : link;
      return {
        kind: stat.isDirectory() ? 'folder' : 'file',
        size: stat.size,
        modifiedAt: stat.mtimeMs,
        isLink: link.isSymbolicLink(),
      };
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  }
  async list(relative: string) {
    try {
      const items = await fs.readdir(this.full(relative), { withFileTypes: true });
      return items.map((item) => ({
        name: item.name,
        kind: item.isDirectory() ? ('folder' as const) : ('file' as const),
        isLink: item.isSymbolicLink(),
      }));
    } catch (error) {
      if (missing(error)) return [];
      throw error;
    }
  }
  async read(relative: string) {
    try {
      return new Uint8Array(await patiently(() => fs.readFile(this.full(relative))));
    } catch (error) {
      if (missing(error) || (error as NodeJS.ErrnoException).code === 'EISDIR') return null;
      throw error;
    }
  }
  async write(relative: string, bytes: Uint8Array) {
    const full = await this.guard(relative);
    await fs.mkdir(path.dirname(full), { recursive: true });
    const temporary = path.join(
      path.dirname(full),
      `.${path.basename(full)}.${randomBytes(4).toString('hex')}.tmp`,
    );
    const mode = await fs.stat(full).then(
      (s) => s.mode,
      () => undefined,
    );
    const handle = await fs.open(temporary, 'w', mode);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await patiently(() => fs.rename(temporary, full));
    } catch (error) {
      await fs.rm(temporary, { force: true });
      throw error;
    }
  }
  async append(relative: string, bytes: Uint8Array) {
    const full = await this.guard(relative);
    await fs.mkdir(path.dirname(full), { recursive: true });
    const handle = await fs.open(full, 'a');
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
  async makeFolder(relative: string) {
    await fs.mkdir(await this.guard(relative), { recursive: true });
  }
  async move(from: string, to: string) {
    const target = await this.guard(to);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const source = await this.guard(from);
    await patiently(() => fs.rename(source, target));
  }
  async remove(relative: string) {
    if (toProjectPath(relative) === '')
      throw new AppError('no', "Blueprint won't delete the project's own folder.");
    await fs.rm(await this.guard(relative), { recursive: true, force: true, maxRetries: 5 });
  }
}
