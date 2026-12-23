/** Finds the file that another one means by a piece of its path. */
import type { ProjectPath } from '../../../shared';
import { baseName, folderOf } from '../../../shared';

const joinedPath = (folder: string, path: string): string | undefined => {
  const parts = folder ? folder.split('/') : [];
  for (const part of path.split('/')) {
    if (part === '..') {
      if (parts.length === 0) return undefined;
      parts.pop();
    } else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
};

export class FileFinder {
  private byName: Map<string, ProjectPath[]> | undefined;
  private known = new Map<string, ProjectPath[]>();
  constructor(private modules: ReadonlyMap<ProjectPath, unknown>) {}

  /** Call when files came or went. */
  forget() {
    this.byName = undefined;
    this.known.clear();
  }
  /** Every file with this name, wherever it is. */
  named(name: string): ProjectPath[] {
    if (!this.byName) {
      this.byName = new Map();
      for (const path of this.modules.keys()) {
        const list = this.byName.get(baseName(path));
        if (list) list.push(path);
        else this.byName.set(baseName(path), [path]);
      }
    }
    return this.byName.get(name) ?? [];
  }
  /**
   * Next to the file first, then any file whose path ends that way, because where a build looks for
   * its files isn't written in the code. Of several, the closest. `endings` are tried when it's not there.
   */
  find(text: string, from: ProjectPath, endings: string[] = []): ProjectPath[] {
    const folder = folderOf(from);
    const key = `${folder}\u0000${text}`;
    const known = this.known.get(key);
    if (known) return known;
    let found: ProjectPath[] = [];
    for (const ending of ['', ...endings]) {
      const beside = joinedPath(folder, text + ending);
      if (beside !== undefined && this.modules.has(beside)) {
        found = [beside];
        break;
      }
      const tail = joinedPath('', (text + ending).replace(/^(\.\.?\/)+/, ''));
      if (!tail) continue;
      const all = this.named(baseName(tail)).filter((path) => path === tail || path.endsWith(`/${tail}`));
      const best = closest(all, folder);
      if (best) {
        found = [best];
        break;
      }
    }
    this.known.set(key, found);
    return found;
  }
}

/** The one that shares the most folders. Two that share the same number are no answer, unless one is higher up. */
function closest(paths: ProjectPath[], folder: string): ProjectPath | undefined {
  if (paths.length < 2) return paths[0];
  const own = folder.split('/');
  const shared = (path: string) => {
    const parts = path.split('/');
    let count = 0;
    while (count < own.length && own[count] === parts[count]) count++;
    return count * 100 - parts.length;
  };
  const order = paths.map((path) => ({ path, score: shared(path) })).sort((a, b) => b.score - a.score);
  return order[0] && order[0].score > (order[1]?.score ?? -1e9) ? order[0].path : undefined;
}
