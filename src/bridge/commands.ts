/**
 * Runs commands for our own agent. Belongs to the desktop: the agent itself never touches Node.
 * The agent asks the person first; this file only runs what it's given, and always ends it.
 */
import { type ChildProcess, type SpawnOptions, spawn } from 'node:child_process';
import path from 'node:path';
import type { CommandRunner } from '../core/agents/drivers/key/tools';
import { AppError } from '../shared';
import { PIPE_VARIABLE, SECRET_VARIABLE } from './pipe';

const WINDOWS = process.platform === 'win32';
/** After asking a program to end, how long until we stop waiting for it. */
const PATIENCE = 2500;

export function commandRunner(): CommandRunner {
  return {
    // Not PowerShell: many PCs don't let it run npm's own scripts.
    shell: WINDOWS ? 'cmd.exe' : 'sh',
    run: (command, { cwd, signal, timeoutMs, onOutput }) =>
      new Promise((resolve, reject) => {
        if (signal.aborted) return resolve({ code: null, timedOut: false });
        if (WINDOWS && /[\r\n]/.test(command)) {
          return reject(
            new AppError('one-line', 'cmd.exe takes one line at a time. Join the parts with &&.'),
          );
        }
        const child: ChildProcess = WINDOWS
          ? spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"chcp 65001>nul & ${command}"`], {
              ...common(cwd),
              // cmd.exe has its own idea of quotes, so the line goes to it untouched.
              windowsVerbatimArguments: true,
            })
          : spawn('/bin/sh', ['-c', command], { ...common(cwd), detached: true });
        let timedOut = false;
        let over = false;
        let giveUp: ReturnType<typeof setTimeout> | undefined;
        const finish = (code: number | null) => {
          if (over) return;
          over = true;
          clearTimeout(timer);
          clearTimeout(giveUp);
          signal.removeEventListener('abort', stop);
          resolve({ code, timedOut });
        };
        const stop = () => {
          endTree(child);
          giveUp ??= setTimeout(() => finish(null), PATIENCE);
        };
        const timer = setTimeout(() => {
          timedOut = true;
          stop();
        }, timeoutMs);
        signal.addEventListener('abort', stop, { once: true });
        for (const stream of [child.stdout, child.stderr]) {
          stream?.setEncoding('utf8');
          stream?.on('data', (text: string) => !over && onOutput(text));
        }
        child.on('error', (error) => {
          onOutput(`${error.message}\n`);
          finish(null);
        });
        child.on('close', (code) => finish(code));
        // A program left behind in the background keeps the pipes open, but the command is done.
        child.on('exit', (code) => {
          giveUp ??= setTimeout(() => {
            endTree(child);
            finish(code);
          }, PATIENCE);
        });
      }),
  };
}

function common(cwd: string): SpawnOptions {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  for (const name of ['ELECTRON_RUN_AS_NODE', PIPE_VARIABLE, SECRET_VARIABLE]) delete env[name];
  return { cwd: path.resolve(cwd), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
}

/** Ends a program and everything it started. */
function endTree(child: ChildProcess) {
  if (child.pid === undefined) return;
  if (WINDOWS) {
    const system = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    spawn(system, ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }).on(
      'error',
      () => child.kill(),
    );
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}
