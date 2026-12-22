/** Real terminals: one pseudo terminal per tab, in the project's folder. */
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { IPty, spawn as spawnPty } from 'node-pty';
import type { Emitter } from '../../core/emitter';
import { AppError, newId, system, type TerminalApi, type TerminalInfo } from '../../shared';
import { endAll, familiesNow, familyOf } from '../family';
import { cleanEnvironment, freshPath, languageOnMac } from './environment';
import { Flow, Output } from './output';
import { type Computer, findShells, type Shell, thisComputer } from './shells';

const MOST = 24;

interface StartInput {
  shell?: string;
  /** Typed into the shell once it's ready, where the person can see it. */
  command?: string;
  title?: string;
  columns?: number;
  rows?: number;
  /** Only for callers in the main process, such as signing in to a second account. */
  env?: Record<string, string>;
  cwd?: string;
}
export interface TerminalService extends Required<TerminalApi> {
  /** Like `create`, with an environment and a folder. Not reachable from the window. */
  start(input?: StartInput): Promise<TerminalInfo>;
  closeAll(): void;
}
export interface TerminalParts {
  spawn?: typeof spawnPty;
  computer?: Computer;
  version?: string;
}

interface Terminal {
  info: TerminalInfo;
  input: StartInput;
  shell: Shell;
  columns: number;
  rows: number;
  pty: IPty | null;
  output: Output;
  flow: Flow;
  end: number;
}

export function createTerminalService(
  emitter: Emitter,
  projectFolder: () => string | null,
  parts: TerminalParts = {},
): TerminalService {
  const computer = parts.computer ?? thisComputer;
  const terminals = new Map<string, Terminal>();
  const windows = computer.platform === 'win32';

  let found: { at: number; shells: Promise<Shell[]> } | null = null;
  const shells = () => {
    // Looked up again after a while, so a shell installed meanwhile shows up without a restart.
    if (!found || Date.now() - found.at > 20_000) found = { at: Date.now(), shells: findShells(computer) };
    return found.shells;
  };
  const need = (id: string): Terminal => {
    const terminal = typeof id === 'string' ? terminals.get(id) : undefined;
    if (!terminal) throw new AppError('no-terminal', 'That terminal is closed.');
    return terminal;
  };
  const tell = (terminal: Terminal, patch: Partial<TerminalInfo> = {}) => {
    terminal.info = { ...terminal.info, ...patch };
    emitter.emit('terminal:changed', { ...terminal.info });
    return { ...terminal.info };
  };
  const freeTitle = (name: string, except?: string) => {
    const taken = new Set(
      [...terminals.values()].filter((t) => t.info.id !== except).map((t) => t.info.title),
    );
    for (let n = 1; ; n++) {
      const title = n === 1 ? name : `${name} ${n}`;
      if (!taken.has(title)) return title;
    }
  };

  async function run(terminal: Terminal) {
    const { input, shell } = terminal;
    const spawn = parts.spawn ?? (await loadPty());
    const language =
      computer.platform === 'darwin' ? await languageOnMac(computer.env, computer.exists) : undefined;
    const env = cleanEnvironment(computer.env, parts.version ?? '', { ...language, ...input.env });
    const fresh = await freshPath(computer);
    if (fresh !== undefined) {
      for (const name of Object.keys(env)) if (name.toLowerCase() === 'path') delete env[name];
      env[windows ? 'Path' : 'PATH'] = fresh;
    }
    const open = (options: object) =>
      spawn(shell.path, shell.args, {
        name: 'xterm-256color',
        cols: terminal.columns,
        rows: terminal.rows,
        cwd: terminal.info.cwd,
        env,
        ...options,
      });
    let pty: IPty;
    try {
      pty = windows ? openOnWindows(open) : open({});
    } catch (error) {
      console.error('[terminal]', error);
      throw new AppError(
        'no-shell',
        `${shell.name} didn't start.`,
        'Try another shell from the arrow beside the plus.',
      );
    }
    terminal.pty = pty;
    terminal.flow = new Flow(
      (text) => {
        terminal.output.add(text);
        terminal.end += text.length;
        emitter.emit('terminal:data', { id: terminal.info.id, data: text, end: terminal.end });
      },
      (on) => {
        // Ended programs can't be held, and don't need to be.
        if (terminal.pty === pty) on ? pty.pause() : pty.resume();
      },
    );
    const { flow } = terminal;
    pty.onData((text) => flow.push(text));
    pty.onExit(({ exitCode }) => {
      if (terminal.pty !== pty) return;
      flow.flush();
      flow.stop();
      terminal.pty = null;
      if (terminals.has(terminal.info.id)) tell(terminal, { running: false, exitCode });
    });
    if (input.command) typeWhenReady(pty, input.command);
  }

  async function start(input: StartInput = {}) {
    if (terminals.size >= MOST) {
      throw new AppError('too-many', `${MOST} terminals are open already.`, 'Close one you no longer need.');
    }
    const all = await shells();
    const shell = all.find((s) => s.id === input.shell) ?? all[0];
    if (!shell) {
      throw new AppError(
        'no-shell',
        'No shell was found on this computer.',
        windows
          ? 'Install PowerShell, then open a terminal again.'
          : 'Install bash or zsh, then open a terminal again.',
      );
    }
    const title = cleanTitle(input.title);
    const terminal: Terminal = {
      info: {
        id: newId('term'),
        title: title || freeTitle(shell.name),
        named: Boolean(title),
        shell: shell.id,
        cwd: await startFolder(input.cwd ?? projectFolder()),
        running: true,
      },
      input: { command: oneLine(input.command), env: input.env },
      shell,
      columns: size(input.columns, 80, 2, 1000),
      rows: size(input.rows, 24, 1, 500),
      pty: null,
      output: new Output(),
      flow: new Flow(
        () => {},
        () => {},
      ),
      end: 0,
    };
    // On the list before it starts, so two at once don't get the same name.
    terminals.set(terminal.info.id, terminal);
    try {
      await run(terminal);
    } catch (error) {
      terminals.delete(terminal.info.id);
      throw error;
    }
    return tell(terminal);
  }

  function end(terminal: Terminal, leaving = false) {
    const { pty } = terminal;
    terminal.pty = null;
    terminal.flow.stop();
    if (pty) void endPrograms(pty, windows, leaving);
  }

  // A terminal belongs to the project it was opened in.
  emitter.on('projects:closed', () => {
    for (const terminal of [...terminals.values()]) {
      terminals.delete(terminal.info.id);
      end(terminal);
      tell(terminal, { running: false, closed: true });
    }
  });

  return {
    shells: async () => (await shells()).map(({ id, name, path: file }) => ({ id, name, path: file })),
    list: async () => [...terminals.values()].map((t) => ({ ...t.info })),
    start,
    create: (input = {}) =>
      start({
        shell: input.shell,
        command: input.command,
        title: input.title,
        columns: input.columns,
        rows: input.rows,
      }),
    history: async (id) => need(id).output.text(),
    async replay(id) {
      const terminal = need(id);
      terminal.flow.flush();
      terminal.flow.reset();
      return { text: terminal.output.text(), end: terminal.end };
    },
    async write(id, data) {
      if (typeof data === 'string') need(id).pty?.write(data);
    },
    async received(id, characters) {
      if (Number.isFinite(characters)) terminals.get(id)?.flow.received(characters);
    },
    async resize(id, columns, rows) {
      const terminal = terminals.get(id);
      if (!terminal) return;
      const next = { columns: size(columns, 80, 2, 1000), rows: size(rows, 24, 1, 500) };
      if (next.columns === terminal.columns && next.rows === terminal.rows) return;
      Object.assign(terminal, next);
      try {
        terminal.pty?.resize(next.columns, next.rows);
      } catch {
        // It ended a moment ago. The end is on its way.
      }
    },
    async rename(id, title) {
      const terminal = need(id);
      const clean = cleanTitle(title);
      return tell(terminal, { title: clean || freeTitle(terminal.shell.name, id), named: Boolean(clean) });
    },
    async restart(id) {
      const terminal = need(id);
      if (terminal.info.running) return { ...terminal.info };
      terminal.info = { ...terminal.info, running: true, cwd: await startFolder(terminal.info.cwd) };
      delete terminal.info.exitCode;
      try {
        await run(terminal);
      } catch (error) {
        terminal.info.running = false;
        throw error;
      }
      return tell(terminal);
    },
    async close(id) {
      const terminal = terminals.get(id);
      if (!terminal) return;
      terminals.delete(id);
      end(terminal);
      tell(terminal, { running: false, closed: true });
    },
    closeAll() {
      for (const terminal of terminals.values()) end(terminal, true);
      terminals.clear();
    },
  };
}

/** Loaded on first use, so the rest of the app still opens if this native part can't. */
async function loadPty(): Promise<typeof spawnPty> {
  try {
    const { spawn } = await import('node-pty');
    if (process.platform === 'darwin') await letHelperRun();
    return spawn;
  } catch (error) {
    console.error('[terminal] node-pty', error);
    throw new AppError(
      'terminal-broken',
      system.system === 'windows'
        ? "The terminal's Windows part didn't load."
        : "The part of the app that runs terminals didn't load.",
      'Installing the app again usually fixes this.',
    );
  }
}

/**
 * On a Mac, node-pty starts shells through a small program that its package holds without permission
 * to run. The packaged app has that put right (`packaging/after-pack.ts`). This is for the others:
 * the app from source, and tests.
 */
async function letHelperRun() {
  const folder = path.dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
  const helper = path.join(folder, 'prebuilds', `darwin-${process.arch}`, 'spawn-helper');
  // Inside the archive these are other files with the same names, and those can't be changed.
  if (helper.includes('app.asar')) return;
  const { mode } = await fs.stat(helper).catch(() => ({ mode: 0o111 }));
  if ((mode & 0o111) !== 0o111) await fs.chmod(helper, 0o755).catch(() => {});
}

/**
 * The newer console engine that comes with the app resizes and closes better than the one in Windows
 * 10. Where it can't start, for example because a company blocks unknown programs, Windows' own does.
 */
function openOnWindows(open: (options: object) => IPty): IPty {
  try {
    return open({ useConptyDll: true });
  } catch (error) {
    console.warn("[terminal] using Windows' own console engine", error);
    return open({});
  }
}

/** Ends the shell and everything still running in it. Windows opened from it stay open. */
async function endPrograms(pty: IPty, windows: boolean, leaving: boolean) {
  const { pid } = pty;
  const hangUp = () => {
    try {
      // On Windows this closes the console, which ends every program attached to it.
      pty.kill();
    } catch {
      // Already gone.
    }
  };
  if (windows) return hangUp();
  // Every command in a shell is a group of its own, so ending the shell's group isn't enough. Asked
  // first, because once the shell is gone nothing says what was started from it.
  const family = leaving ? familiesNow([pid]) : await familyOf(pid);
  hangUp();
  endAll([-pid], 'SIGHUP');
  // They get a moment to finish what they were doing. The app doesn't wait for that when it closes.
  if (leaving) return endAll(family, 'SIGTERM');
  setTimeout(() => endAll([...family, -pid, pid]), 1500).unref();
}

/** Waits for the prompt before typing, so nothing gets lost while the shell starts. */
function typeWhenReady(pty: IPty, command: string) {
  let typed = false;
  let quiet: NodeJS.Timeout | undefined;
  const type = () => {
    if (typed) return;
    typed = true;
    clearTimeout(quiet);
    clearTimeout(late);
    listener.dispose();
    try {
      pty.write(`${command}\r`);
    } catch {
      // It ended before it was ready.
    }
  };
  const late = setTimeout(type, 6000);
  const listener = pty.onData(() => {
    clearTimeout(quiet);
    quiet = setTimeout(type, 250);
  });
  pty.onExit(() => {
    typed = true;
    clearTimeout(quiet);
    clearTimeout(late);
  });
}

async function startFolder(wanted: string | null | undefined): Promise<string> {
  if (wanted && path.isAbsolute(wanted)) {
    const stat = await fs.stat(wanted).catch(() => null);
    if (stat?.isDirectory()) return wanted;
  }
  return os.homedir();
}
const size = (value: unknown, otherwise: number, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.floor(value)))
    : otherwise;
// biome-ignore lint/suspicious/noControlCharactersInRegex: taking control characters out is the point
const control = /[\x00-\x1f\x7f-\x9f]+/g;
const cleanTitle = (title: unknown) =>
  typeof title === 'string' ? title.replace(control, ' ').trim().slice(0, 60) : '';
/** One command is one line. A second line would run by itself. */
const oneLine = (command: unknown) =>
  typeof command === 'string' ? command.replace(control, ' ').trim() || undefined : undefined;
