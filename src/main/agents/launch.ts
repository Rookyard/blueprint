/**
 * Starts programs, and makes sure they end.
 *
 * - Always by absolute path and never through a shell. npm installs programs on Windows as small
 *   `.cmd` files; those are read, and what they point at is started directly. Any other `.cmd` goes
 *   through cmd.exe with arguments that can't be misread, or not at all.
 * - No console window appears.
 * - A program is stopped together with everything it started, also when the app itself quits.
 */
import { type ChildProcessWithoutNullStreams, spawn, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { AppError, isMac, system } from '../../shared';
import { endAll, familiesNow, familyOf } from '../family';
import {
  type Computer,
  cmdProgram,
  findProgram,
  joinFolders,
  searchFolders,
  taskkillProgram,
  thisComputer,
} from './find';

export interface Command {
  file: string;
  args: string[];
  /** The arguments are one ready-made line for cmd.exe. */
  verbatim?: boolean;
}

/**
 * What npm writes for a program: `"%_prog%" --flags "%dp0%\node_modules\x\bin\x.js" %*`, or
 * `"%dp0%\node_modules\x\x.exe"   %*`. Null for anything that isn't exactly that.
 */
export function readShim(text: string): { target: string; node: string[] | null } | null {
  const line = text.split(/\r?\n/).findLast((l) => l.includes('%*'));
  // A file that sets variables of its own needs to run as it is.
  if (!line || /^\s*@?SET\s+(?![\s"]*(?:dp0|_prog|PATHEXT)=)/im.test(text)) return null;
  const script = /"%_prog%"\s+((?:[\w.=:-]+\s+)*)"%(?:~dp0|dp0%)\\?([^"%]+\.(?:m?js|cjs))"\s+%\*\s*$/i.exec(
    line,
  );
  if (script?.[2]) return { target: script[2], node: (script[1] ?? '').split(/\s+/).filter(Boolean) };
  const program = /^(?:.*&)?\s*@?"%(?:~dp0|dp0%)\\?([^"%]+\.exe)"\s+%\*\s*$/i.exec(line);
  return program?.[1] ? { target: program[1], node: null } : null;
}

/**
 * One line for `cmd.exe /d /s /c`. Inside double quotes cmd.exe takes everything as it is, except `"`
 * and `%`, and a line break ends the command. There is no dependable way to escape those for a batch
 * file, so an argument that has one is refused instead of guessed at.
 */
export function cmdLine(file: string, args: string[]): string {
  const quote = (text: string) => {
    if (/["%\r\n\0]/.test(text)) {
      throw new AppError(
        'bad-argument',
        "This program can't be started safely with that text.",
        `Take out any " or % from "${text.replace(/[\r\n\0]+/g, ' ').slice(0, 60)}" and try again.`,
      );
    }
    // The program behind the batch file reads `\"` as a quote, so a final backslash is doubled.
    return `"${text.replace(/\\+$/, (slashes) => slashes + slashes)}"`;
  };
  return `"${[file, ...args].map(quote).join(' ')}"`;
}

/** Works out what to really start. */
export async function resolveCommand(
  file: string,
  args: string[],
  options: { computer?: Computer; readFile?: (file: string) => Promise<string>; folders?: string[] } = {},
): Promise<Command> {
  const computer = options.computer ?? thisComputer;
  if (computer.platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return { file, args };
  const read = options.readFile ?? ((f: string) => fs.readFile(f, 'utf8'));
  const shim = readShim(await read(file).catch(() => ''));
  if (shim) {
    const folder = path.win32.dirname(file);
    const target = path.win32.join(folder, shim.target);
    if (await computer.exists(target)) {
      if (!shim.node) return { file: target, args };
      const beside = path.win32.join(folder, 'node.exe');
      const node = (await computer.exists(beside))
        ? beside
        : await findProgram(['node.exe'], computer, options.folders);
      if (node) return { file: node, args: [...shim.node, target, ...args] };
    }
  }
  return {
    file: cmdProgram(computer.env),
    args: ['/d', '/s', '/v:off', '/c', cmdLine(file, args)],
    verbatim: true,
  };
}

/** Our own settings, Electron's, and marks that say "you're running inside another agent". */
const NOT_THEIRS =
  /^(ELECTRON_|BLUEPRINT_|CHROME_|VITE_|VITEST|npm_|NODE_OPTIONS$|NODE_ENV$|INIT_CWD$|CLAUDECODE$|CLAUDE_CODE_(ENTRYPOINT|CHILD_SESSION|SSE_PORT|SESSION_ID)$|=)/i;

/** The person's own environment with a fresh PATH, minus what isn't meant for the program. */
export async function programEnv(
  change: { set?: Record<string, string>; unset?: string[] } = {},
  computer: Computer = thisComputer,
  folders?: string[],
): Promise<Record<string, string>> {
  const windows = computer.platform === 'win32';
  // First, because on a Mac this is also when the rest of the person's environment comes in.
  const lookIn = folders ?? (await searchFolders(computer));
  const same = (a: string, b: string) => (windows ? a.toLowerCase() === b.toLowerCase() : a === b);
  const env: Record<string, string> = {};
  const replaced = [...Object.keys(change.set ?? {}), ...(change.unset ?? []), 'PATH'];
  for (const [name, value] of Object.entries(computer.env)) {
    if (value === undefined || NOT_THEIRS.test(name) || replaced.some((r) => same(r, name))) continue;
    env[name] = value;
  }
  env[windows ? 'Path' : 'PATH'] = joinFolders(lookIn, computer.platform);
  // Keeps cmd.exe from running a program that happens to lie in the project folder.
  if (windows) env.NoDefaultCurrentDirectoryInExePath = '1';
  return Object.assign(env, change.set);
}

export interface Ended {
  code: number | null;
  signal: string | null;
}
export interface Running {
  pid: number;
  /** Resolves false when the program no longer listens. */
  write(text: string | Uint8Array): Promise<boolean>;
  /** Says "that's all": most programs finish by themselves then. */
  endInput(): void;
  interrupt(): void;
  /** Stops reading what it prints, or goes on. A program that prints too fast waits then. */
  hold(on: boolean): void;
  /** Ends it and everything it started. Resolves when it's gone. */
  end(patience?: number): Promise<void>;
  ended: Promise<Ended>;
  readonly running: boolean;
  /** The last lines it wrote to its error output, with secrets taken out. */
  complaints(): string;
}
export interface LaunchInput {
  file: string;
  args?: string[];
  cwd: string;
  env: Record<string, string>;
  /** Never shown in anything this module hands back. */
  secrets?: string[];
  /** `file` is a whole command line for the system's shell. Only for commands an agent asked to run. */
  shell?: boolean;
  onLine?: (line: string) => void;
  /** Everything it prints, both outputs, as it comes. For commands rather than protocols. */
  onText?: (text: string, from: 'output' | 'error') => void;
  /** Its ordinary output, byte for byte. For files and for programs that don't write UTF-8. */
  onBytes?: (bytes: Buffer) => void;
}

/** One line may be this long. A program that never sends a line break is cut off, not collected. */
const LONGEST_LINE = 64 * 1024 * 1024;
const alive = new Set<{ pid: number }>();
let watchingExit = false;

export function hideSecrets(text: string, secrets: string[] = []): string {
  let clean = text;
  for (const secret of secrets) if (secret.length >= 4) clean = clean.split(secret).join('[hidden]');
  // Keys of the common providers, in case a program prints one that isn't ours.
  return clean.replace(/\b(sk-|xai-|ghp_|gho_|github_pat_|AIza)[A-Za-z0-9_-]{16,}/g, '[hidden]');
}

export async function launch(input: LaunchInput): Promise<Running> {
  const windows = process.platform === 'win32';
  const command: Command = !input.shell
    ? await resolveCommand(input.file, input.args ?? [])
    : windows
      ? { file: cmdProgram(), args: ['/d', '/s', '/c', `"chcp 65001>nul & ${input.file}"`], verbatim: true }
      : { file: '/bin/sh', args: ['-c', input.file] };
  const child = await new Promise<ChildProcessWithoutNullStreams>((resolve, reject) => {
    const started = spawn(command.file, command.args, {
      cwd: input.cwd,
      env: input.env,
      stdio: 'pipe',
      windowsHide: true,
      windowsVerbatimArguments: command.verbatim ?? false,
      // Its own group, so the whole family can be ended together. Windows uses taskkill for that.
      detached: !windows,
    });
    started.once('spawn', () => resolve(started));
    started.once('error', (error) => reject(couldNotStart(input.file, error)));
  });
  const entry = { pid: child.pid as number };
  alive.add(entry);
  if (!watchingExit) {
    watchingExit = true;
    process.on('exit', endAllNow);
  }

  let running = true;
  let complaints = '';
  const errors = new StringDecoder('utf8');
  child.stderr.on('data', (chunk: Buffer) => {
    const text = errors.write(chunk);
    complaints = (complaints + text).slice(-8000);
    input.onText?.(text, 'error');
  });
  const output = new StringDecoder('utf8');
  let rest: string[] = [];
  let length = 0;
  child.stdout.on('data', (chunk: Buffer) => {
    input.onBytes?.(chunk);
    if (!input.onText && !input.onLine) return;
    const text = output.write(chunk);
    input.onText?.(text, 'output');
    if (!input.onLine) return;
    const parts = text.split('\n');
    const last = parts.pop() ?? '';
    for (const part of parts) {
      const line = rest.join('') + part;
      rest = [];
      length = 0;
      if (line.trim()) input.onLine(line);
    }
    length += last.length;
    if (length > LONGEST_LINE) {
      rest = [];
      length = 0;
    } else if (last) rest.push(last);
  });
  child.stdin.on('error', () => {});
  child.on('error', () => {});

  const ended = new Promise<Ended>((resolve) => {
    let result: Ended = { code: null, signal: null };
    const finish = () => {
      if (!running) return;
      running = false;
      alive.delete(entry);
      const line = rest.join('');
      rest = [];
      if (line.trim()) input.onLine?.(line);
      resolve(result);
    };
    child.on('exit', (code, signal) => {
      result = { code, signal };
      // Something it started can keep the pipes open forever, so don't wait for `close` long.
      setTimeout(finish, 1000).unref();
    });
    child.on('close', finish);
  });

  return {
    pid: entry.pid,
    ended,
    get running() {
      return running;
    },
    complaints: () => hideSecrets(complaints, input.secrets).trim(),
    write: (text) =>
      new Promise((resolve) => {
        if (!running || !child.stdin.writable) return resolve(false);
        child.stdin.write(text, (error) => resolve(!error));
      }),
    endInput: () => {
      if (child.stdin.writable) child.stdin.end();
    },
    interrupt: () => {
      // Windows has no way to send Ctrl+C to a program without a console.
      if (running && !windows) signalGroup(entry.pid, 'SIGINT');
    },
    hold: (on) => {
      for (const from of [child.stdout, child.stderr]) on ? from.pause() : from.resume();
    },
    end: async (patience = 1500) => {
      if (!running) return;
      const family = windows ? [] : await familyOf(entry.pid);
      if (child.stdin.writable) child.stdin.end();
      const quiet = await Promise.race([ended.then(() => true), after(patience)]);
      if (quiet) {
        // What it started may outlive it. Harmless when nothing is left.
        if (!windows) signalGroup(entry.pid, 'SIGKILL');
        endAll(family);
        return;
      }
      if (windows) {
        await new Promise<void>((resolve) => {
          const killer = spawn(taskkillProgram(), ['/PID', String(entry.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
          });
          killer.once('close', () => resolve());
          killer.once('error', () => {
            child.kill();
            resolve();
          });
        });
      } else {
        signalGroup(entry.pid, 'SIGTERM');
        if (!(await Promise.race([ended.then(() => true), after(1500)]))) signalGroup(entry.pid, 'SIGKILL');
        endAll(family);
      }
      await Promise.race([ended, after(3000)]);
    },
  };
}

const after = (ms: number) => new Promise<false>((resolve) => setTimeout(() => resolve(false), ms).unref());

function signalGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal);
  } catch {
    // Already gone.
  }
}

/** The app is closing: no waiting, no promises. */
function endAllNow() {
  if (process.platform !== 'win32') endAll(familiesNow([...alive].map(({ pid }) => pid)));
  for (const { pid } of alive) {
    if (process.platform === 'win32') {
      spawnSync(taskkillProgram(), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else signalGroup(pid, 'SIGKILL');
  }
  alive.clear();
}

function couldNotStart(file: string, error: NodeJS.ErrnoException): AppError {
  const name = path.basename(file).replace(/\.(exe|cmd|bat)$/i, '');
  if (error.code === 'ENOENT') {
    return new AppError(
      'not-installed',
      `${name} isn't where it used to be.`,
      'Install it again, then try once more.',
    );
  }
  if (error.code === 'EACCES' || error.code === 'EPERM') {
    return new AppError(
      'blocked',
      `${system.name} didn't let ${name} start.`,
      isMac
        ? 'Privacy & Security in System Settings says so when macOS blocked it.'
        : 'Check whether your antivirus blocked it.',
    );
  }
  return new AppError('did-not-start', `${name} didn't start (${error.code ?? 'unknown reason'}).`);
}

/** Runs something to its end and collects what it prints, up to a limit. */
export async function runOnce(
  input: Omit<LaunchInput, 'onLine' | 'onText'> & { stdin?: string; timeout?: number; most?: number },
): Promise<Ended & { output: string; timedOut: boolean }> {
  let output = '';
  const most = input.most ?? 200_000;
  const program = await launch({
    ...input,
    onText: (text) => {
      if (output.length < most) output += text;
    },
  });
  if (input.stdin) await program.write(input.stdin);
  program.endInput();
  const result = await Promise.race([program.ended, after(input.timeout ?? 15_000)]);
  if (result) return { ...result, output: hideSecrets(output, input.secrets), timedOut: false };
  await program.end(0);
  return { code: null, signal: null, output: hideSecrets(output, input.secrets), timedOut: true };
}
