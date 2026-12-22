/** Notices what others do with git: in the terminal, in another program, or an agent. */
import { type FSWatcher, promises as fs, watch } from 'node:fs';
import path from 'node:path';

/** The rest of a .git folder is storage, and there it can be very busy. */
const TELLING =
  /^(HEAD|index|config|config\.worktree|packed-refs|FETCH_HEAD|MERGE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|refs|logs|refs[\\/].*|logs[\\/]HEAD|rebase-(merge|apply)([\\/].*)?|hooks([\\/].*)?)$/;
const MOST_FOLDERS = 300;

export function followGit(dirs: string[], changed: () => void): () => void {
  const watchers = new Map<string, FSWatcher>();
  let stopped = false;
  const listen = (folder: string, below: string, recursive: boolean) => {
    if (stopped || watchers.has(folder) || watchers.size >= MOST_FOLDERS) return;
    try {
      const watcher = watch(folder, { recursive, persistent: false }, (_kind, name) => {
        const hint = name === null ? 'HEAD' : below + name.toString();
        if (hint.endsWith('.lock') || !TELLING.test(hint)) return;
        changed();
        if (!recursive && hint.startsWith('refs')) void walk();
      });
      const forget = () => {
        watcher.close();
        watchers.delete(folder);
      };
      watcher.on('error', forget);
      watchers.set(folder, watcher);
    } catch {
      // It's gone, or the system has no watches left. Whatever happens in here still refreshes by itself.
    }
  };
  /** Where one watch can't cover everything below, every folder with branches gets its own. */
  const walk = async () => {
    for (const dir of dirs) {
      const queue = ['refs'];
      while (queue.length > 0 && watchers.size < MOST_FOLDERS && !stopped) {
        const below = queue.shift() as string;
        const folder = path.join(dir, below);
        const items = await fs.readdir(folder, { withFileTypes: true }).catch(() => null);
        if (!items) {
          watchers.get(folder)?.close();
          watchers.delete(folder);
          continue;
        }
        listen(folder, `${below}/`, false);
        for (const item of items) if (item.isDirectory()) queue.push(`${below}/${item.name}`);
      }
    }
  };
  const whole = process.platform !== 'linux';
  for (const dir of new Set(dirs)) {
    listen(dir, '', whole);
    if (!whole) listen(path.join(dir, 'logs'), 'logs/', false);
  }
  if (!whole) void walk();
  return () => {
    stopped = true;
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
  };
}
