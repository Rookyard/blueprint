import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { thisComputer } from '../../agents/find';
import { ownPython } from './python-home';

let top = '';
beforeEach(async () => {
  top = await fs.mkdtemp(path.join(os.tmpdir(), 'blueprint-python-'));
});
afterEach(() => fs.rm(top, { recursive: true, force: true }));

/** Says that it ran, and nothing else. */
async function pretend(folder: string) {
  await fs.mkdir(folder, { recursive: true });
  for (const name of ['python3', 'python'])
    await fs.writeFile(path.join(folder, name), '#!/bin/sh\necho ran >> "$(dirname "$0")/ran"\nexit 1\n', {
      mode: 0o755,
    });
}
const ran = (folder: string) =>
  fs.access(path.join(folder, 'ran')).then(
    () => true,
    () => false,
  );

describe.skipIf(process.platform === 'win32')('looking for Python', () => {
  it('never runs one that came with the project, also when the PATH leads there', async () => {
    const [project, elsewhere] = [path.join(top, 'project'), path.join(top, 'elsewhere')];
    await pretend(path.join(project, 'bin'));
    await pretend(elsewhere);
    const computer = {
      ...thisComputer,
      env: { ...process.env, PATH: [path.join(project, 'bin'), elsewhere].join(':') },
      storedPaths: async () => [],
    };
    await ownPython(project, computer);
    expect(await ran(path.join(project, 'bin'))).toBe(false);
    expect(await ran(elsewhere)).toBe(true);
  });
});
