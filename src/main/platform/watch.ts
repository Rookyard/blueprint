/** v0 of the folder watcher. Owned by the `files` area. */
import path from 'node:path';
import { watch } from 'chokidar';
import type { FileChange } from '../../shared';

type Raw = Omit<FileChange, 'actor'>;

export async function watchFolder(
  root: string,
  hide: () => string[],
  report: (changes: Raw[]) => Promise<void>,
): Promise<() => Promise<void>> {
  let batch = new Map<string, Raw>();
  let timer: NodeJS.Timeout | null = null;
  const flush = () => {
    timer = null;
    const changes = [...batch.values()];
    batch = new Map();
    void report(changes).catch((error) => console.error('[watch]', error));
  };
  const add = (type: Raw['type'], kind: Raw['kind']) => (full: string) => {
    const relative = path.relative(root, full).split(path.sep).join('/');
    if (!relative) return;
    batch.set(relative, { path: relative, type, kind });
    timer ??= setTimeout(flush, 50);
  };
  const watcher = watch(root, {
    ignoreInitial: true,
    ignored: (full) => hide().includes(path.basename(full)) || /\.[0-9a-f]{8}\.tmp$/.test(full),
    awaitWriteFinish: { stabilityThreshold: 80, pollInterval: 20 },
  });
  watcher
    .on('add', add('added', 'file'))
    .on('change', add('changed', 'file'))
    .on('unlink', add('removed', 'file'))
    .on('addDir', add('added', 'folder'))
    .on('unlinkDir', add('removed', 'folder'))
    .on('error', (error) => console.error('[watch]', error));
  await new Promise<void>((resolve) => watcher.once('ready', () => resolve()));
  return async () => {
    if (timer) clearTimeout(timer);
    await watcher.close();
  };
}
