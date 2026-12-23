/** From full paths on this computer to paths in the project, and back. */
import path from 'node:path';
import type { DebugFrame, ProjectPath } from '../../shared';

/** The two systems that keep `A.ts` and `a.ts` as one file. */
const loose = process.platform === 'win32' || process.platform === 'darwin';
const same = (text: string) => (loose ? text.toLowerCase() : text);

/** Null for what isn't in the project. */
export function projectPathOf(root: string, file: string): ProjectPath | null {
  if (!path.isAbsolute(file)) return null;
  const clean = path.normalize(file);
  const start = root.endsWith(path.sep) ? root : root + path.sep;
  if (!same(clean).startsWith(same(start))) return null;
  return clean.slice(start.length).split(path.sep).join('/');
}
export const fullPath = (root: string, file: ProjectPath) => path.join(root, ...file.split('/'));

/** Folders in a project that hold what other people wrote. */
const PACKAGES = /(^|\/)(node_modules|site-packages|dist-packages|\.venv|venv|\.yarn|vendor|_deps)\//;

export function originOf(
  root: string,
  file: string | null,
  system = false,
): Pick<DebugFrame, 'from' | 'path' | 'source'> {
  if (system || file === null || !path.isAbsolute(file)) {
    return { from: 'system', ...(file ? { source: file } : {}) };
  }
  const inside = projectPathOf(root, file);
  if (inside !== null && !PACKAGES.test(inside)) return { from: 'project', path: inside };
  const source = file.split(path.sep).join('/');
  // `vite/dist/node/chunks/dep.js` says more than forty folders in front of it.
  const short =
    /^.*\/(?:node_modules|site-packages|dist-packages|pkg\/mod|registry\/src\/[^/]+|gems\/[\d.]+\/gems)\/(.+)$/.exec(
      source,
    )?.[1];
  return { from: 'package', source: short ?? source };
}
