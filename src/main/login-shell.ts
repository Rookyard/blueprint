/**
 * What the person's own shell sets up, for a Mac. An app that's started from the Dock gets a PATH with
 * nothing in it but the system's own folders. Homebrew, nvm and most installers add theirs in files
 * that only a shell reads, and so do people with `export CLAUDE_CONFIG_DIR=...`. So their shell is
 * asked once, the way a new terminal starts it, and what it says is added to our own environment.
 *
 * Everything that starts programs waits for that through `thisComputer` in `agents/find.ts`.
 * Terminals don't get it: a shell in there reads those files itself.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type Env = Record<string, string | undefined>;

/** The environment as the system gave it, before anything was added. */
export const givenEnvironment: Env = { ...process.env };

/** A shell that asks a question at the start, or waits for a network drive, gets this long. */
const PATIENCE = 10_000;

/** Belongs to that one shell, or to us, and means nothing or something wrong anywhere else. */
const NOT_OURS =
  /^(_|PWD|OLDPWD|SHLVL|SHELL_SESSION\w*|TERM\w*|COLORTERM|LINES|COLUMNS|PS\d|PROMPT\w*|ITERM\w*|XPC_\w*|ELECTRON_\w*|BLUEPRINT_\w*|CHROME_\w*|NODE_OPTIONS|NODE_ENV|DYLD_\w*)$/;

/** The shell from the person's account, and zsh where that isn't known: every Mac has it. */
export function loginShell(env: Env = givenEnvironment): string {
  const known = [env.SHELL, accountShell(), '/bin/zsh', '/bin/bash', '/bin/sh'];
  return known.find((file) => file && path.posix.isAbsolute(file) && existsSync(file)) ?? '/bin/sh';
}
function accountShell(): string | null {
  try {
    return os.userInfo().shell;
  } catch {
    return null;
  }
}

/** How each shell is told to read its files and then run one command. */
export function argumentsFor(shell: string, command: string): string[] {
  const name = path.posix.basename(shell);
  // These take nothing else beside `-l`.
  if (name === 'tcsh' || name === 'csh') return ['-ic', command];
  if (name === 'pwsh') return ['-Login', '-Command', `& ${command}`];
  return ['-l', '-i', '-c', command];
}

/** What a new shell of this person would have. Null when it can't be asked. */
export function askShell(
  shell: string,
  env: Env = givenEnvironment,
  patience = PATIENCE,
): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    // Files of a shell print greetings and warnings too. What's between two marks is ours.
    const mark = randomBytes(12).toString('hex');
    const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
    const script = `process.stdout.write("${mark}" + JSON.stringify(process.env) + "${mark}")`;
    const command = `${quote(process.execPath)} -e ${quote(script)}`;
    let output = '';
    let done = false;
    const finish = (value: Record<string, string> | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        // Its own group, so whatever its files started goes with it.
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Gone already, which is the usual case.
      }
      resolve(value);
    };
    const child = spawn(shell, argumentsFor(shell, command), {
      env: { ...env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' } as NodeJS.ProcessEnv,
      cwd: os.homedir(),
      stdio: ['ignore', 'pipe', 'ignore'],
      detached: true,
    });
    const timer = setTimeout(() => finish(null), patience);
    child.on('error', () => finish(null));
    child.on('exit', () => setTimeout(() => finish(null), 300));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text: string) => {
      if (output.length < 4_000_000) output += text;
      const [, found, rest] = output.split(mark);
      if (found === undefined || rest === undefined) return;
      try {
        finish(JSON.parse(found));
      } catch {
        finish(null);
      }
    });
  });
}

const foldersOf = (list: string | undefined) =>
  (list ?? '').split(':').filter((folder) => path.posix.isAbsolute(folder));

/**
 * What to add to our own environment. The shell's folders come first, in its order, because that's
 * the order the person sees in a terminal. Anything we were given stays as it was given.
 */
export function whatToAdd(ours: Env, theirs: Record<string, string>): Record<string, string> {
  const added: Record<string, string> = {};
  for (const [name, value] of Object.entries(theirs)) {
    if (name !== 'PATH' && ours[name] === undefined && !NOT_OURS.test(name)) added[name] = value;
  }
  const folders = [...new Set([...foldersOf(theirs.PATH), ...foldersOf(ours.PATH)])];
  if (folders.length > 0) added.PATH = folders.join(':');
  return added;
}

/**
 * What the person tells every Node, like a larger memory. It isn't added to our own environment, because
 * our own parts run in Node too. The debugger hands it on.
 */
export let shellNodeOptions: string | undefined;

let asked: { at: number; answer: Promise<void> } | null = null;
/** Programs get installed while the app is open, so an old answer isn't good enough to look with. */
const GOOD_FOR = 60_000;

/** Settles once our environment has what the person's shell adds. Does nothing outside macOS. */
export function shellEnvironment({ again = false } = {}): Promise<void> {
  if (process.platform !== 'darwin') return Promise.resolve();
  if (asked && !(again && Date.now() - asked.at > GOOD_FOR)) return asked.answer;
  const answer = askShell(loginShell()).then((theirs) => {
    shellNodeOptions = theirs?.NODE_OPTIONS || undefined;
    if (theirs)
      Object.assign(process.env, whatToAdd({ ...process.env, PATH: givenEnvironment.PATH }, theirs));
    else console.warn("[shell] The person's shell didn't say which folders it uses.");
  });
  asked = { at: Date.now(), answer };
  return answer;
}
