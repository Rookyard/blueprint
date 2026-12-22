/**
 * Where a project's repository is, and what it brought along. Read as plain text and before git itself
 * looks at any of it, because git has settings that start programs.
 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readConfig, runs, type Setting } from '../../core/git/config';

export interface Place {
  /** The top folder of the files. */
  top: string;
  /** Where the project is below that, with a slash at the end. Empty when it's the top itself. */
  prefix: string;
  gitDir: string;
  /** The same as `gitDir`, except in a second folder of the same repository. */
  commonDir: string;
  settings: Setting[];
  /** Its own hooks by name, without git's samples. */
  hooks: string[];
  /** What it would run, in plain words. */
  why: string[];
  /** Exactly those things. A yes holds for this and nothing else. */
  mark: string;
}

const read = (file: string) => fs.readFile(file, 'utf8').catch(() => null);
const kindOf = async (file: string) => {
  const stat = await fs.stat(file).catch(() => null);
  return stat ? (stat.isDirectory() ? 'folder' : 'file') : null;
};

/** The same test git makes. A folder that fails it is passed over, and the search goes on above. */
async function commonDirOf(gitDir: string): Promise<string | null> {
  if ((await read(path.join(gitDir, 'HEAD'))) === null) return null;
  const shared = (await read(path.join(gitDir, 'commondir')))?.trim();
  const common = shared ? path.resolve(gitDir, shared) : gitDir;
  const folders = await Promise.all(['objects', 'refs'].map((name) => kindOf(path.join(common, name))));
  return folders.every((kind) => kind === 'folder') ? common : null;
}

/** Null when the project isn't in a repository. */
export async function findPlace(root: string): Promise<Place | null> {
  const start = await fs.realpath(root).catch(() => root);
  for (let top = start; ; top = path.dirname(top)) {
    const at = path.join(top, '.git');
    const kind = await kindOf(at);
    let gitDir: string | null = kind === 'folder' ? at : null;
    if (kind === 'file') {
      const line = /^gitdir: (.+?)\r?\n?$/.exec((await read(at)) ?? '')?.[1];
      gitDir = line ? path.resolve(top, line) : null;
    }
    const commonDir = gitDir && (await commonDirOf(gitDir));
    if (gitDir && commonDir) {
      const below = path.relative(top, start).split(path.sep).join('/');
      return {
        top,
        prefix: below ? `${below}/` : '',
        gitDir,
        commonDir,
        ...(await belongings(gitDir, commonDir)),
      };
    }
    if (path.dirname(top) === top) return null;
  }
}

const MOST_FILES = 20;
async function belongings(
  gitDir: string,
  commonDir: string,
): Promise<Pick<Place, 'settings' | 'hooks' | 'why' | 'mark'>> {
  const settings: Setting[] = [];
  const why: string[] = [];
  const held: string[] = [];
  const seen = new Set<string>();
  const take = async (file: string): Promise<void> => {
    if (seen.has(file) || seen.size >= MOST_FILES) return;
    seen.add(file);
    for (const setting of readConfig((await read(file)) ?? '')) {
      settings.push(setting);
      const words = runs(setting);
      if (!words) continue;
      why.push(words);
      held.push(`${setting.key}=${setting.value}`);
      if (/^include(if\..*)?\.path$/i.test(setting.key)) {
        const home = setting.value.replace(/^~(?=[\\/])/, () => os.homedir());
        await take(path.resolve(path.dirname(file), home));
      }
    }
  };
  await take(path.join(commonDir, 'config'));
  await take(path.join(gitDir, 'config.worktree'));

  const folder = path.join(commonDir, 'hooks');
  const hooks: string[] = [];
  for (const name of (await fs.readdir(folder).catch((): string[] => [])).sort()) {
    if (name.endsWith('.sample') || name.startsWith('.')) continue;
    const file = path.join(folder, name);
    const stat = await fs.stat(file).catch(() => null);
    // Windows doesn't mark programs, so there every file counts.
    if (!stat?.isFile() || (process.platform !== 'win32' && (stat.mode & 0o111) === 0)) continue;
    hooks.push(name);
    held.push(
      `hook ${name} ${createHash('sha256')
        .update(await fs.readFile(file))
        .digest('hex')}`,
    );
  }
  if (hooks.length > 0) {
    const names =
      hooks.length > 4 ? `${hooks.slice(0, 4).join(', ')} and ${hooks.length - 4} more` : hooks.join(', ');
    why.push(
      `It has ${hooks.length === 1 ? 'a script' : 'scripts'} that git runs when you commit, switch or push: ${names}.`,
    );
  }
  return { settings, hooks, why, mark: held.length > 0 ? JSON.stringify(held) : '' };
}
