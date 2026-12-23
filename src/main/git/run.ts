/** Finds the person's own git and runs it: never with a question it could hang on, never through a shell. */
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanWords, explain, progressWords, type Trying } from '../../core/git/words';
import { AppError } from '../../shared';
import { findProgram, searchFolders } from '../agents/find';
import { launch, programEnv, type Running, runOnce } from '../agents/launch';

/** Lists of files on the way in, and what's needed to read a repository safely, are there since this one. */
const OLDEST = [2, 25] as const;

export interface GitProgram {
  file: string;
  version: [number, number];
  env: Record<string, string>;
}
export type FoundGit = GitProgram | { old: string } | null;

/** Where Git for Windows puts itself when it leaves the PATH alone. */
function gitFolders(): string[] {
  if (process.platform !== 'win32') return [];
  const { env } = process;
  return [
    [env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'cmd'],
    [env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Git', 'cmd'],
    [env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Git', 'cmd'],
  ].map((parts) => path.join(...(parts as [string, ...string[]])));
}

/** Belongs to whoever started us: inside a hook, for example, these point at another repository. */
const NOT_OURS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_PREFIX',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_EXTERNAL_DIFF',
  'GIT_DIFF_OPTS',
  'GIT_REFLOG_ACTION',
  'GIT_LITERAL_PATHSPECS',
  'GIT_GLOB_PATHSPECS',
  'GIT_NOGLOB_PATHSPECS',
  'GIT_ICASE_PATHSPECS',
  'GIT_TRACE',
  'LC_ALL',
];

export async function findGit(): Promise<FoundGit> {
  const folders = [...(await searchFolders()), ...gitFolders()];
  const file = await findProgram(['git'], undefined, folders);
  if (!file) return null;
  // A Mac without Apple's tools has a git that only offers to install them, in a window of its own.
  if (process.platform === 'darwin' && file === '/usr/bin/git') {
    const tools = await runOnce({ file: '/usr/bin/xcode-select', args: ['-p'], cwd: '/', env: {} }).catch(
      () => null,
    );
    if (tools?.code !== 0) return null;
  }
  const { env: own } = process;
  const env = await programEnv(
    {
      unset: NOT_OURS,
      set: {
        // Its words are read here, so they have to be English. Everything else stays in their language.
        LANGUAGE: 'en',
        LC_MESSAGES: 'C',
        ...(own.LC_ALL ? { LANG: own.LC_ALL, LC_CTYPE: own.LC_ALL } : {}),
        GIT_TERMINAL_PROMPT: '0',
        GIT_PAGER: 'cat',
        PAGER: 'cat',
        GIT_EDITOR: ':',
        GIT_SEQUENCE_EDITOR: ':',
      },
    },
    undefined,
    folders,
  );
  const said = await runOnce({ file, args: ['--version'], cwd: os.homedir(), env }).catch(() => null);
  const found = /git version ((\d+)\.(\d+)\S*)/.exec(said?.output ?? '');
  if (!found) return null;
  const version: [number, number] = [Number(found[2]), Number(found[3])];
  const [major, minor] = OLDEST;
  if (version[0] < major || (version[0] === major && version[1] < minor)) return { old: found[1] as string };
  return { file, version, env };
}

/** For everything. Without these, a folder that only looks like a repository could bring settings along. */
const set = (...settings: string[]) => settings.flatMap((setting) => ['-c', setting]);
const ALWAYS = set(
  'safe.bareRepository=explicit',
  'core.quotePath=false',
  'color.ui=false',
  // Repositories inside this one are left alone. They'd bring settings that nobody said yes to.
  'submodule.recurse=false',
  'diff.ignoreSubmodules=dirty',
);
/** For looking. It writes nothing and starts nothing, whatever the settings say. */
const LOOKING = [
  '--no-optional-locks',
  ...set(
    'core.fsmonitor=false',
    'log.showSignature=false',
    'i18n.logOutputEncoding=UTF-8',
    // It would take the lock to write down which files are the same after all, right under someone's commit.
    'diff.autoRefreshIndex=false',
  ),
];

export interface Ran {
  code: number | null;
  out: Buffer;
  /** What it complained about, or said on the way. */
  err: string;
  /** There was more than `most`, and the rest was left out. */
  cut: boolean;
}
export interface RunInput {
  /** Changes something: takes locks and runs what the person's settings and hooks say. */
  acts?: boolean;
  stdin?: string | Uint8Array;
  env?: Record<string, string>;
  most?: number;
  /** Its output while it comes. Return true to stop it there. */
  onBytes?: (bytes: Buffer) => boolean | undefined;
  onProgress?: (words: string) => void;
  /** Given while it runs, so it can be ended. */
  running?: (program: Running | null) => void;
}
export const LOTS = 256 * 1024 * 1024;

/**
 * Names are only names here, never patterns. Set just for commands that are given some: a hook, or a
 * git that git itself starts (`git stash` does), may well use patterns, and would find nothing.
 */
function takesNames(args: string[]): boolean {
  const dashes = args.indexOf('--');
  return args.includes('--pathspec-file-nul') || (dashes !== -1 && dashes < args.length - 1);
}

export class Git {
  constructor(
    readonly program: GitProgram,
    /** The top of the repository. */
    readonly cwd: string,
    /** For every run, like where the files are when the settings say something else. */
    public env: Record<string, string> = {},
  ) {}

  async run(args: string[], input: RunInput = {}): Promise<Ran> {
    const { onBytes, onProgress, most = LOTS } = input;
    const chunks: Buffer[] = [];
    let size = 0;
    let cut = false;
    let program: Running | null = null;
    let err = '';
    program = await launch({
      file: this.program.file,
      args: [...ALWAYS, ...(input.acts ? [] : LOOKING), ...args],
      cwd: this.cwd,
      // A repository further up isn't this one.
      env: {
        ...this.program.env,
        ...this.env,
        GIT_CEILING_DIRECTORIES: path.dirname(this.cwd),
        ...(takesNames(args) ? { GIT_LITERAL_PATHSPECS: '1' } : {}),
        ...input.env,
      },
      onBytes: (bytes) => {
        if (cut) return;
        if (onBytes) cut = onBytes(bytes) === true;
        else {
          size += bytes.length;
          if (size > most) cut = true;
          else chunks.push(bytes);
        }
        if (cut) void program?.end(0);
      },
      ...(input.acts
        ? {
            onText: (text: string) => {
              err = (err + text).slice(-60_000);
              if (!onProgress) return;
              const words = text.split(/[\r\n]/).flatMap((line) => progressWords(line) ?? []);
              const last = words.at(-1);
              if (last) onProgress(last);
            },
          }
        : {}),
    });
    input.running?.(program);
    if (input.stdin !== undefined) await program.write(input.stdin);
    program.endInput();
    const { code } = await program.ended;
    input.running?.(null);
    return { code: cut ? 0 : code, out: Buffer.concat(chunks), err: err || program.complaints(), cut };
  }
  /** Like `run`, and what went wrong comes as an error that a person can read. */
  async must(args: string[], input: RunInput & Trying = {}): Promise<Ran> {
    const ran = await this.run(args, input);
    if (ran.code !== 0) throw explain(ran.err, input);
    return ran;
  }
  async text(args: string[], input: RunInput = {}): Promise<string> {
    return (await this.must(args, input)).out.toString('utf8');
  }
  /** The same without complaints: null when git couldn't say. */
  async maybe(args: string[], input: RunInput = {}): Promise<string | null> {
    const { code, out } = await this.run(args, input);
    return code === 0 ? out.toString('utf8') : null;
  }
}

/** ssh asks its questions on a terminal nobody sees. With this it says no instead. */
export function sshCommand(given: { env: Record<string, string>; setting?: string }): Record<string, string> {
  const own = given.env.GIT_SSH_COMMAND ?? given.setting;
  // PuTTY's programs know other switches, and ask in a window of their own.
  if ((!own && given.env.GIT_SSH) || /plink|putty/i.test(own ?? '')) return {};
  return { GIT_SSH_COMMAND: `${own ?? 'ssh'} -o BatchMode=yes` };
}

/** What one of the project's own scripts said when it stopped something. */
export const hookSaidNo = (err: string) =>
  new AppError('hook', "One of this project's hooks said no.", cleanWords(err) || 'It gave no reason.');

export const isThere = (file: string) => existsSync(file);
