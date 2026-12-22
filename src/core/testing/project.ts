import { readHere } from '../analysis/service';
import { Emitter } from '../emitter';
import { MemoryFolder } from '../platform/memory';
import { OpenProject } from '../project';

/** An open project in memory, for tests. */
export async function openMemoryProject(files: Record<string, string>) {
  const folder = new MemoryFolder('test', files);
  const project = new OpenProject(
    {
      id: 'test',
      root: null,
      isSample: false,
      folder,
      data: new MemoryFolder('data'),
      readGraph: readHere(folder),
      hide: () => ['.git', 'node_modules'],
      trash: async (paths) => {
        for (const path of paths) await folder.remove(path);
      },
    },
    new Emitter(),
  );
  await project.start();
  return { project, folder };
}
