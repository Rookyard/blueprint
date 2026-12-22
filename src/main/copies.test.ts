import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { OwnCopy } from '../core/agents/swarm/copies';
import { readHere } from '../core/analysis/service';
import { Emitter } from '../core/emitter';
import { OpenProject } from '../core/project';
import { diskCopies } from './copies';
import { DiskFolder } from './platform/disk';

let base = '';
beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'blueprint-copies-'));
});
afterEach(() => fs.rm(base, { recursive: true, force: true }));

async function make(files: Record<string, string>) {
  const root = path.join(base, 'My project');
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
  const data = path.join(base, 'data');
  await fs.mkdir(data);
  const project = new OpenProject(
    {
      id: 'p',
      root,
      isSample: false,
      folder: new DiskFolder(root),
      data: new DiskFolder(data),
      readGraph: readHere(new DiskFolder(root)),
      hide: () => ['.git', 'node_modules'],
      trash: async () => {},
    },
    new Emitter(),
  );
  await project.start();
  const [moment] = (await project.history.list({ limit: 1 })).moments;
  const copy = new OwnCopy(project, 's_1', ['.git', 'node_modules'], diskCopies);
  await copy.make(moment?.id ?? null);
  return { root, project, copy };
}
const me = { kind: 'agent', agentId: 'a', sessionId: 's_1', name: 'Ada' } as const;

it('copies tracked files, links the packages, and brings work back', async () => {
  const { root, copy } = await make({
    '.gitignore': '.env\n',
    '.env': 'secret',
    'src/a.ts': 'a',
    'node_modules/p/index.js': 'p',
  });
  const at = copy.root ?? '';
  expect(await fs.readFile(path.join(at, 'src/a.ts'), 'utf8')).toBe('a');
  expect(await fs.readFile(path.join(at, 'node_modules/p/index.js'), 'utf8')).toBe('p');
  await expect(fs.stat(path.join(at, '.env'))).rejects.toThrow();
  expect(await copy.changed()).toEqual([]);

  // A program works in the folder directly.
  await fs.writeFile(path.join(at, 'src/a.ts'), 'better');
  await fs.writeFile(path.join(at, 'b.ts'), 'new');
  expect(await copy.changed()).toEqual(['b.ts', 'src/a.ts']);
  expect((await copy.merge(me, 'Work', '')).conflicts).toEqual([]);
  expect(await fs.readFile(path.join(root, 'src/a.ts'), 'utf8')).toBe('better');
  expect(await copy.changed()).toEqual([]);
});

it('never touches the real packages when a copy is cleared', async () => {
  const { root, copy } = await make({ 'a.ts': 'a', 'node_modules/p/index.js': 'p' });
  await copy.remove();
  await expect(fs.stat(copy.root ?? '')).rejects.toThrow();
  expect(await fs.readFile(path.join(root, 'node_modules/p/index.js'), 'utf8')).toBe('p');
});
