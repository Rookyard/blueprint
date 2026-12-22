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

export const outsideFiles: OutsideFiles = {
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
