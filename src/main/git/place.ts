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

/** Another computer's folder on Windows. Even a look at one signs in there, so that waits for a yes. */
const isShared = (file: string) => process.platform === 'win32' && /^[\\/]{2}/.test(file);

/** The same test git makes. A folder that fails it is passed over, and the search goes on above. */
async function commonDirOf(gitDir: string): Promise<string | null> {
  if ((await read(path.join(gitDir, 'HEAD'))) === null) return null;
  const shared = (await read(path.join(gitDir, 'commondir')))?.trim();
  const common = shared ? path.resolve(gitDir, shared) : gitDir;
  const folders = await Promise.all(['objects', 'refs'].map((name) => kindOf(path.join(common, name))));
  return folders.every((kind) => kind === 'folder') ? common : null;
}

/** What `.git` in a folder is, or leads to. */
async function gitDirIn(top: string): Promise<string | null> {
  const at = path.join(top, '.git');
  const kind = await kindOf(at);
  if (kind !== 'file') return kind === 'folder' ? at : null;
  const line = /^gitdir: (.+?)\r?\n?$/.exec((await read(at)) ?? '')?.[1];
  const to = line ? path.resolve(top, line) : null;
  return to && isShared(to) && !isShared(top) ? null : to;
}

/** The folders in a repository that are repositories of their own, as git's list of files has them. */
export type InnerFolders = (top: string, gitDir: string) => Promise<string[]>;

/** Null when the project isn't in a repository. */
export async function findPlace(root: string, inner: InnerFolders): Promise<Place | null> {
  const start = await fs.realpath(root).catch(() => root);
  for (let top = start; ; top = path.dirname(top)) {
    const gitDir = await gitDirIn(top);
    const commonDir = gitDir && (await commonDirOf(gitDir));
    if (gitDir && commonDir) {
      const below = path.relative(top, start).split(path.sep).join('/');
      return {
        top,
        prefix: below ? `${below}/` : '',
        gitDir,
        commonDir,
        ...(await everything({ top, gitDir, commonDir }, inner)),
      };
    }
    if (path.dirname(top) === top) return null;
  }
}

/** The repository's own things, and those of repositories that git starts programs in from here. */
async function everything(
  { top, gitDir, commonDir }: { top: string; gitDir: string; commonDir: string },
  inner: InnerFolders,
) {
  const own = await belongings(gitDir, commonDir);
  const why = [...own.why];
  const held: string[] = own.mark ? [own.mark] : [];
  for (const { key, value } of own.settings) {
    const name = /^remote\.(.+)\.(?:push)?url$/.exec(key)?.[1];
    const folder = name && localFolder(value, top);
    if (!folder) continue;
    if (isShared(folder)) {
      why.push(
        `Its server ${name} is a shared folder, "${folder}". Scripts in it can run here when you push.`,
      );
      held.push(`server ${folder}`);
      continue;
    }
    const inside = await serverIn(folder);
    if (!inside?.mark || held.includes(`server ${folder} ${inside.mark}`)) continue;
    why.push(
      ...inside.why.map((words) => `Its server ${name} is a folder on this computer, "${folder}". ${words}`),
    );
    held.push(`server ${folder} ${inside.mark}`);
  }
  // Git looks for changes in repositories inside this one with their settings. It never runs their hooks here.
  const queue = [{ at: top, gitDir }];
  for (let looked = 0; queue.length > 0 && looked < MOST_INSIDE; looked++) {
    const next = queue.shift() as { at: string; gitDir: string };
    for (const link of await inner(next.at, next.gitDir)) {
      const at = path.join(next.at, ...link.split('/'));
      const dir = await gitDirIn(at);
      const common = dir && (await commonDirOf(dir));
      if (!dir || !common) continue;
      queue.push({ at, gitDir: dir });
      const inside = await belongings(dir, common, false);
      if (!inside.mark) continue;
      const name = path.relative(top, at).split(path.sep).join('/');
      why.push(...inside.why.map((words) => `The repository inside it, ${name}, has settings too. ${words}`));
      held.push(`inside ${name} ${inside.mark}`);
    }
  }
  // One of them alone is written the way it always was, so an old yes still counts.
  const mark = held.length > 1 || (held.length > 0 && !own.mark) ? JSON.stringify(held) : own.mark;
  return { ...own, why, mark };
}
/** The folder an address means, when it isn't on another computer. Git runs that repository's scripts here. */
function localFolder(address: string, top: string): string | null {
  const file = /^file:\/\/(?:localhost)?(\/.*)$/i.exec(address)?.[1];
  if (file) return path.resolve(process.platform === 'win32' ? file.replace(/^\/(?=[a-z]:)/i, '') : file);
  if (/^[a-z][\w+.-]*:\/\//i.test(address) || /^[\w+.-]+::/.test(address) || address === '') return null;
  const drive = process.platform === 'win32' && /^[a-z]:/i.test(address);
  // `host:path` is a server, unless there's a slash before the colon.
  if (!drive && /^[^/\\]*:/.test(address)) return null;
  return path.resolve(top, address);
}
/** Git tries these in turn, so `../server` can be `../server.git`. */
async function serverIn(folder: string) {
  for (const at of [folder, `${folder}.git`]) {
    for (const gitDir of [await gitDirIn(at), at]) {
      const commonDir = gitDir && (await commonDirOf(gitDir));
      if (gitDir && commonDir) return belongings(gitDir, commonDir);
    }
  }
  return null;
}

const MOST_FILES = 20;
const MOST_INSIDE = 50;
async function belongings(
  gitDir: string,
  commonDir: string,
  withHooks = true,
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
        const at = path.resolve(path.dirname(file), home);
        if (!isShared(at)) await take(at);
      }
    }
  };
  await take(path.join(commonDir, 'config'));
  await take(path.join(gitDir, 'config.worktree'));

  const folder = path.join(commonDir, 'hooks');
  const hooks: string[] = [];
  const names = withHooks ? await fs.readdir(folder).catch((): string[] => []) : [];
  for (const name of names.sort()) {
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
