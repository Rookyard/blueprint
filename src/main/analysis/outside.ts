/** Reads installed packages, right away and without waiting, because the TypeScript compiler can't wait. */
import fs from 'node:fs';
import type { OutsideFiles } from '../../core/analysis/typescript/resolve';

export const slashes = (path: string) => path.replaceAll('\\', '/');
const MOST = 8_000_000;

const statOf = (path: string) => fs.statSync(path, { throwIfNoEntry: false });
const quietly = <T>(work: () => T, otherwise: T): T => {
  try {
    return work();
  } catch {
    // Locked, gone or not allowed: for types, that's the same as not there.
    return otherwise;
  }
};

const local: OutsideFiles = {
  read: (path) =>
    quietly(() => {
      const stat = statOf(path);
      return stat?.isFile() && stat.size < MOST ? fs.readFileSync(path, 'utf8') : undefined;
    }, undefined),
  fileExists: (path) => quietly(() => statOf(path)?.isFile() ?? false, false),
  folderExists: (path) => quietly(() => statOf(path)?.isDirectory() ?? false, false),
  folders: (path) =>
    quietly(
      () =>
        fs
          .readdirSync(path, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
          .map((entry) => entry.name),
      [],
    ),
  realPath: (path) => quietly(() => slashes(fs.realpathSync.native(path)), path),
};

/**
 * The same, without other computers. Only asking Windows whether `\\server\share\x` is there makes it
 * knock on that server and offer the person's sign-in, and any `import` in a project can say that.
 */
export function outsideFilesFor(root: string): OutsideFiles {
  const flat = (path: string) => slashes(path).toLowerCase();
  // A project that lives on a network share may of course look around on that share.
  const share = /^\/\/[^/]+\/[^/]+/.exec(flat(root))?.[0];
  const isFar = (path: string) => {
    const at = flat(path);
    return at.startsWith('//') && (share === undefined || !`${at}/`.startsWith(`${share}/`));
  };
  return {
    read: (path) => (isFar(path) ? undefined : local.read(path)),
    fileExists: (path) => !isFar(path) && local.fileExists(path),
    folderExists: (path) => !isFar(path) && local.folderExists(path),
    folders: (path) => (isFar(path) ? [] : local.folders(path)),
    realPath: (path) => (isFar(path) ? path : local.realPath(path)),
  };
}
