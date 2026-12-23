/**
 * How every Node program that a command starts gets a debugger, also when `npm run dev` starts Node
 * inside Node inside Node. A small script is loaded first by each of them (`NODE_OPTIONS=--require`). It
 * opens the program's own debugger on a port the system picks, only for this computer, says where by
 * leaving a note in a folder only this person can read, and waits until the breakpoints are in place.
 */
import { randomBytes } from 'node:crypto';
import { type FSWatcher, promises as fs, rmSync, watch } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Runs in the person's program, on any Node since 14, so it's plain old JavaScript. It must never throw. */
export const HOOK = `'use strict';
(function () {
  try {
    var fs = require('fs'), path = require('path');
    var threads = require('worker_threads');
    if (!threads.isMainThread || process.versions.electron) return;
    var script = String(process.argv[1] || '');
    // \`npm\` and the tools in \`.bin\` are links. What they lead to says what they are.
    try { if (script) script = fs.realpathSync(script); } catch (error) {}
    script = script.replace(/\\\\/g, '/');
    // Programs that only start others. Nobody wants to stop inside those.
    if (/(^|\\/)(npm|npx)-cli\\.js$|\\/node_modules\\/(npm|pnpm|yarn|corepack|cross-env|nodemon|concurrently|npm-run-all2?|dotenv-cli|env-cmd|nx|turbo|lerna|wireit)\\/|\\/\\.yarn\\/releases\\/|\\/corepack\\/|(^|\\/)(yarn|pnpm)(-[\\w.]+)?\\.c?js$|\\/tsx\\/dist\\/cli\\.mjs$/.test(script)) return;
    // Left from a time when somebody was listening.
    if (!fs.existsSync(__filename)) return;
    process.kill(OWNER, 0);
    var inspector = require('inspector');
    if (!inspector.url()) inspector.open(0, '127.0.0.1', false);
    var note = path.join(__dirname, process.pid + '-' + Date.now());
    fs.writeFileSync(note, JSON.stringify({
      url: inspector.url(), pid: process.pid, parent: process.ppid, script: script,
      args: process.argv.slice(2), test: !!process.env.NODE_TEST_CONTEXT || process.execArgv.indexOf('--test') >= 0
    }));
    fs.renameSync(note, note + '.json');
    inspector.waitForDebugger();
  } catch (error) {}
})();
`;

/** What a program says about itself. */
export interface Hello {
  port: number;
  id: string;
  pid: number;
  parent: number;
  script: string;
  args: string[];
  test: boolean;
}

export interface Meeting {
  /** To add to the program's environment. */
  options: string;
  close(): Promise<void>;
}

/** Taken away in any case, also when the app is closed in the middle of something. */
const folders = new Set<string>();
const tidy = () => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
};

/** Makes the place where programs say hello. `met` is called once for each. */
export async function openMeeting(met: (hello: Hello) => void): Promise<Meeting> {
  // The name is asked of the system in full, because Windows may hand out a shortened one.
  const base = await fs.realpath(os.tmpdir());
  const folder = await fs.mkdtemp(path.join(base, `debug-${randomBytes(4).toString('hex')}-`));
  if (folders.size === 0) {
    process.off('exit', tidy);
    process.on('exit', tidy);
  }
  folders.add(folder);
  const hook = path.join(folder, 'hook.cjs');
  await fs.writeFile(hook, HOOK.replace('OWNER', String(process.pid)), { mode: 0o600 });
  let open = true;
  const seen = new Set<string>();
  const look = async () => {
    const names = await fs.readdir(folder).catch(() => [] as string[]);
    for (const name of names) {
      if (!open || !name.endsWith('.json') || seen.has(name)) continue;
      seen.add(name);
      const file = path.join(folder, name);
      const text = await fs.readFile(file, 'utf8').catch(() => '');
      await fs.rm(file, { force: true }).catch(() => {});
      const hello = readHello(text);
      if (hello && open) met(hello);
    }
  };
  let watcher: FSWatcher | null = null;
  try {
    watcher = watch(folder, () => void look());
    watcher.on('error', () => {});
  } catch {
    // The slower way below still works.
  }
  // Watching may miss something on a busy computer, and a program would wait forever.
  const timer = setInterval(() => void look(), watcher ? 400 : 60);
  return {
    // Forward slashes: a backslash means something else in there.
    options: `--require "${hook.replace(/\\/g, '/')}"`,
    close: async () => {
      open = false;
      clearInterval(timer);
      watcher?.close();
      await fs.rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
      folders.delete(folder);
    },
  };
}

export function readHello(text: string): Hello | null {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    const at = /^ws:\/\/127\.0\.0\.1:(\d+)\/([\w-]+)$/.exec(String(raw.url));
    if (!at) return null;
    return {
      port: Number(at[1]),
      id: at[2] as string,
      pid: Number(raw.pid),
      parent: Number(raw.parent),
      script: String(raw.script ?? ''),
      args: Array.isArray(raw.args) ? raw.args.map(String) : [],
      test: raw.test === true,
    };
  } catch {
    return null;
  }
}

/** What Node itself prints when a debugger comes and goes. Nobody asked for those lines. */
export const isChatter = (line: string) =>
  /^(Debugger (listening on ws:\/\/\S+|attached\.|ending on ws:\/\/\S+)|For help, see: https:\/\/nodejs\.org\/\S*|Waiting for the debugger to disconnect\.\.\.)\s*$/.test(
    line,
  );
