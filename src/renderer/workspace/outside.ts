/** Files dropped from Explorer or the Finder, which know nothing of the project. */
import type { ProjectPath } from '../../shared';

const plain = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');
/**
 * Which of these files are in the project, by the names it knows them by. Windows and macOS don't tell
 * capitals apart, so neither does this, unless two files differ in nothing else.
 */
export function sortOutside(
  files: readonly string[],
  root: string,
  known: readonly ProjectPath[],
): { inside: ProjectPath[]; outside: string[] } {
  const start = `${plain(root)}/`;
  const exact = new Set(known);
  const loose = new Map(known.map((path) => [path.toLowerCase(), path]));
  const inside: ProjectPath[] = [];
  const outside: string[] = [];
  for (const file of files) {
    const path = plain(file);
    const within = path.toLowerCase().startsWith(start.toLowerCase()) ? path.slice(start.length) : null;
    const found = within === null ? undefined : exact.has(within) ? within : loose.get(within.toLowerCase());
    if (found) inside.push(found);
    else outside.push(path.slice(path.lastIndexOf('/') + 1));
  }
  return { inside, outside };
}
