/** A real repository in a temporary folder, with the project that shows it. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readHere } from '../../../src/core/analysis/service';
import { MemoryFolder } from '../../../src/core/platform/memory';
import { openMemoryProject } from '../../../src/core/testing/project';
import { createGitService, type GitParts } from '../../../src/main/git/service';
import { DiskFolder } from '../../../src/main/platform/disk';
import type { AppError, GitChange, GitReady, GitState } from '../../../src/shared';

const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'git-test-')));
// Nobody's own settings, and none of this computer's.
const settings = path.join(base, 'global');
writeFileSync(settings, '[user]\n\tname = Ada\n\temail = ada@example.com\n[init]\n\tdefaultBranch = main\n');
process.env.GIT_CONFIG_GLOBAL = settings;
process.env.GIT_CONFIG_NOSYSTEM = '1';
export const globalSettings = settings;

let count = 0;
const stops: Array<() => Promise<void>> = [];
export async function cleanUp() {
  for (const stop of stops.splice(0)) await stop();
}
export const removeAll = () => rmSync(base, { recursive: true, force: true, maxRetries: 5 });

/** Git as someone would use it in a terminal. */
export function gitIn(cwd: string, args: string[], options: { ok?: boolean; input?: string } = {}): string {
  const ran = spawnSync('git', args, { cwd, encoding: 'utf8', input: options.input, env: process.env });
  if (ran.status !== 0 && !options.ok) throw new Error(`git ${args.join(' ')}\n${ran.stdout}${ran.stderr}`);
  return ran.stdout;
}
export const newFolder = (name = 'project') => {
  const folder = path.join(base, String(++count), name);
  mkdirSync(folder, { recursive: true });
  return folder;
};

export interface World {
  root: string;
  top: string;
  git: ReturnType<typeof createGitService>;
  /** The same in a terminal, at the top of the repository. */
  sh: (...args: string[]) => string;
  write: (file: string, text: string | Uint8Array) => void;
  read: (file: string) => string;
  ready: () => Promise<GitReady>;
  /** `M.` is chosen, `.M` is open, `MM` is both. */
  marks: () => Promise<Record<string, string>>;
  states: GitState[];
  titles: () => Promise<string[]>;
  project: Awaited<ReturnType<typeof openMemoryProject>>['project'];
  emitter: Awaited<ReturnType<typeof openMemoryProject>>['emitter'];
  trash: string[];
}

export async function world(
  files: Record<string, string | Uint8Array> = {},
  options: {
    init?: boolean;
    commit?: boolean;
    sub?: string;
    folder?: string;
    parts?: Partial<GitParts>;
    before?: (top: string) => void;
  } = {},
): Promise<World> {
  const top = options.folder ?? newFolder();
  const root = options.sub ? path.join(top, options.sub) : top;
  mkdirSync(root, { recursive: true });
  const write: World['write'] = (file, text) => {
    const at = path.join(root, file);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, text);
  };
  const sh: World['sh'] = (...args) => gitIn(top, args);
  if (options.init !== false && !options.folder) sh('init', '-q', '-b', 'main');
  for (const [file, text] of Object.entries(files)) write(file, text);
  if (options.commit !== false && options.init !== false && Object.keys(files).length > 0) {
    sh('add', '-A');
    sh('commit', '-qm', 'First');
  }
  options.before?.(top);
  const disk = new DiskFolder(root);
  const trash: string[] = [];
  const { project, emitter } = await openMemoryProject(
    {},
    {
      folder: disk,
      root,
      readGraph: readHere(disk),
      trash: async (paths) => {
        for (const one of paths) {
          trash.push(one);
          await disk.remove(one);
        }
      },
    },
  );
  const states: GitState[] = [];
  emitter.on('git:changed', (state) => states.push(state));
  const git = createGitService({
    emitter,
    project: () => project,
    root: () => root,
    data: new MemoryFolder('app'),
    ...options.parts,
  });
  stops.push(async () => {
    await git.stop();
    await project.stop();
  });
  const ready = async () => {
    const state = await git.refresh();
    if (state.kind !== 'ready') throw new Error(`git is ${JSON.stringify(state)}`);
    return state;
  };
  return {
    root,
    top,
    git,
    sh,
    write,
    read: (file) => readFileSync(path.join(root, file), 'utf8'),
    ready,
    marks: async () => {
      const letter = { added: 'A', changed: 'M', removed: 'D', moved: 'R', 'kind-changed': 'T', new: '?' };
      return Object.fromEntries(
        (await ready()).files.map((file) => [
          file.path,
          file.clash ?? `${file.chosen ? letter[file.chosen] : '.'}${file.open ? letter[file.open] : '.'}`,
        ]),
      );
    },
    states,
    titles: async () => (await project.history.list({})).moments.map((moment) => moment.title),
    project,
    emitter,
    trash,
  };
}
export const codeOf = async (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => 'fine',
    (error: AppError) => error.code ?? String(error),
  );
/** A piece as text, with its marks. */
export const drawn = (change: GitChange) =>
  change.pieces.map((piece) =>
    piece.lines.map((line) => `${{ same: ' ', added: '+', removed: '-' }[line.kind]}${line.text}`),
  );
export const lines = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}\n`).join('');
