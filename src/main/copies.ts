/** Quick copies of a project for agents that work in a folder of their own. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { CopyHost } from '../core/agents/swarm/copies';
import { toProjectPath } from '../shared';

export const diskCopies: CopyHost = {
  async write(root, relative, bytes) {
    // A copy can be made again, so it skips the careful (and slow) way project files are written.
    const full = path.join(root, ...toProjectPath(relative).split('/'));
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, bytes);
  },
  async link(target, at) {
    // Junctions need no special rights on Windows. Elsewhere this is an ordinary link.
    await fs.symlink(path.resolve(target), at, 'junction');
  },
  async remove(root) {
    const names = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    // Links first, by themselves, so nothing they lead to can ever be reached.
    for (const item of names) {
      if (!item.isSymbolicLink()) continue;
      const at = path.join(root, item.name);
      await fs.unlink(at).catch(() => fs.rmdir(at));
    }
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  },
};
