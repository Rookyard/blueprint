/** The words on a tab: its name, and a folder when two names are the same. */
import { baseName, type ProjectPath } from '../../shared';
import { viewType } from './registry';
import { pathOfTab, type Tab } from './store';

export const titleOf = (tab: Tab): string => {
  try {
    return viewType(tab.type)?.title(tab.params) ?? tab.type;
  } catch {
    return tab.type;
  }
};

/**
 * For files that share a name, the shortest part of the folder that tells them apart:
 * `web/app/page.tsx` and `web/shop/page.tsx` become "app" and "shop".
 */
export function folderHints(paths: ProjectPath[]): Map<ProjectPath, string> {
  const hints = new Map<ProjectPath, string>();
  const byName = new Map<string, Set<ProjectPath>>();
  for (const path of paths) {
    const name = baseName(path);
    byName.set(name, (byName.get(name) ?? new Set()).add(path));
  }
  for (const same of byName.values()) {
    if (same.size < 2) continue;
    const folders = new Map([...same].map((path) => [path, path.split('/').slice(0, -1)]));
    for (const [path, parts] of folders) {
      let hint = parts.join('/') || 'top folder';
      for (let depth = 1; depth <= parts.length; depth++) {
        const tail = parts.slice(-depth).join('/');
        const alone = [...folders].every(
          ([p, other]) => p === path || other.slice(-depth).join('/') !== tail,
        );
        if (alone) {
          hint = parts.slice(-depth)[0] ?? tail;
          // Enough to tell them apart, but say when there's more in between.
          if (depth > 1) hint = `${hint}/…`;
          break;
        }
      }
      hints.set(path, hint);
    }
  }
  return hints;
}
export function hintsFor(tabs: Tab[]): Map<string, string> {
  const paths = tabs.map(pathOfTab).filter((path) => path !== null);
  const byPath = folderHints(paths);
  const hints = new Map<string, string>();
  for (const tab of tabs) {
    const hint = byPath.get(pathOfTab(tab) ?? '');
    if (hint) hints.set(tab.id, hint);
  }
  return hints;
}
