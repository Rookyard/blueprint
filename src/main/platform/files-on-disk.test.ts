/** The files service on a real folder, checked against git itself, and with a lot of files. */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChangeAttribution } from '../../core/attribution';
import { FilesService } from '../../core/files/service';
import { DiskFolder } from './disk';

const run = promisify(execFile);
let root = '';
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bp-files-')));
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

const open = () =>
  new FilesService(new DiskFolder(root), {
    hide: () => ['.git', 'node_modules'],
    trash: async (paths) => {
      for (const p of paths) await fs.rm(path.join(root, p), { recursive: true });
    },
    attribution: new ChangeAttribution(),
    changed: async () => {},
  });
async function put(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
}
async function whatGitSees(): Promise<string[]> {
  await run('git', ['init', '-q', '.'], { cwd: root });
  await run('git', ['config', 'core.ignorecase', 'true'], { cwd: root });
  const { stdout } = await run('git', ['ls-files', '-o', '--exclude-standard', '-z'], { cwd: root });
  return stdout.split('\0').filter(Boolean).sort();
}

describe('.gitignore', () => {
  it('leaves out exactly what git leaves out', async () => {
    const names = [
      'a.log',
      'keep.log',
      'build/x.js',
      'build/deep/y.js',
      'lib/z.ts',
      'lib/build/w.ts',
      'notes.md',
    ];
    const everywhere = ['', 'packages/one/', 'packages/two/', 'packages/two/inner/', 'odd [name]/'];
    const files: Record<string, string> = {};
    for (const folder of everywhere) for (const name of names) files[folder + name] = '';
    await put({
      ...files,
      '.gitignore': '# words\n*.log\n!keep.log\nbuild/\n/lib\n\\#odd\n**/inner/*.md\nCASE.txt\n',
      'case.txt': '',
      '#odd': '',
      'trailing space ': '',
      'packages/one/.gitignore': '!build/\n!a.log\n/notes.md\n',
      'packages/two/.gitignore': 'lib/*\n!lib/build\n*\n!*/\n!*.ts\n!.gitignore\n',
      'packages/two/inner/.gitignore': '!notes.md\nz.ts\n',
      'odd [name]/.gitignore': '!build/\n',
    });
    expect((await open().all()).sort()).toEqual(await whatGitSees());
  });
  it('reads the rules a person keeps out of the project', async () => {
    await put({ 'a.txt': '', 'mine.txt': '' });
    await whatGitSees();
    await fs.writeFile(path.join(root, '.git/info/exclude'), 'mine.txt\n');
    expect(await open().all()).toEqual(['a.txt']);
  });
});

describe('links', () => {
  it('never goes in circles, and lists only what is in the project', async () => {
    await put({ 'src/a.ts': 'tea' });
    await fs.symlink(root, path.join(root, 'src/up'), process.platform === 'win32' ? 'junction' : 'dir');
    const files = open();
    expect(await files.all()).toEqual(['src/a.ts']);
    expect(await files.list('src')).toMatchObject([
      { name: 'up', kind: 'folder', isLink: true },
      { name: 'a.ts', kind: 'file', isLink: false },
    ]);
    expect((await files.search({ text: 'tea' })).hits).toHaveLength(1);
    await files.trash(['src/up']).catch(() => {});
    expect(await fs.readFile(path.join(root, 'src/a.ts'), 'utf8')).toBe('tea');
  });
});

describe('a big project', () => {
  it('lists and searches 20,000 files without holding up the app', { timeout: 60_000 }, async () => {
    const rules = ['node_modules/', 'dist', '*.log', '.env*', '!.env.example', 'coverage/', '*.tsbuildinfo'];
    await fs.writeFile(path.join(root, '.gitignore'), rules.join('\n'));
    for (let a = 0; a < 40; a++) {
      for (let b = 0; b < 10; b++) {
        const folder = path.join(root, `area-${a}`, `part-${b}`);
        await fs.mkdir(folder, { recursive: true });
        const text = 'export const value = 1;\n'.repeat(60);
        await Promise.all(
          Array.from({ length: 50 }, (_, i) =>
            fs.writeFile(path.join(folder, `file-${i}.ts`), i === 7 && b === 3 ? `${text}// needle` : text),
          ),
        );
      }
    }
    const files = open();
    let longest = 0;
    let last = performance.now();
    const beat = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 1);
    const time = async <T>(work: () => Promise<T>): Promise<[T, number]> => {
      const start = performance.now();
      const result = await work();
      return [result, Math.round(performance.now() - start)];
    };
    const [all, listing] = await time(() => files.all());
    const [one, searching] = await time(() => files.search({ text: 'needle' }));
    const [many, stopping] = await time(() => files.search({ text: 'value', limit: 500 }));
    const [, pattern] = await time(() => files.search({ text: 'need[a-z]+$', regex: true }));
    clearInterval(beat);
    expect(all).toHaveLength(20_001);
    expect(one.hits).toHaveLength(40);
    expect(many).toMatchObject({ more: true });
    console.info(
      `20,000 files: list ${listing} ms, search ${searching} ms, first 500 ${stopping} ms, ` +
        `pattern ${pattern} ms, longest hold-up ${Math.round(longest)} ms`,
    );
    // With room for a computer that's busy with other things.
    expect(longest).toBeLessThan(800);
  });
});
