/** A real folder with real programs in it, and the debugger as the app has it. */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readHere } from '../../../src/core/analysis/service';
import { Emitter } from '../../../src/core/emitter';
import { MemoryFolder } from '../../../src/core/platform/memory';
import { OpenProject } from '../../../src/core/project';
import { createDebugService } from '../../../src/main/debug/service';
import { DiskFolder } from '../../../src/main/platform/disk';
import type { DebugLine, DebugSession, DebugStart, DebugValue, SymbolId } from '../../../src/shared';
import { defaultSettings } from '../../../src/shared';

export const repository = path.resolve(import.meta.dirname, '../../..');

/** Every world that was opened in a test, so nothing keeps running when one fails. */
const open = new Set<() => Promise<void>>();
export async function closeWorlds() {
  await Promise.all([...open].map((close) => close()));
}

export async function debugWorld(files: Record<string, string>, options: { packages?: boolean } = {}) {
  // A space and an accent, because people have those in their names.
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'dé bug-'));
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.join(root, path.dirname(name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
  if (options.packages) {
    await fs.symlink(
      await fs.realpath(path.join(repository, 'node_modules')),
      path.join(root, 'node_modules'),
      'junction',
    );
  }
  const emitter = new Emitter();
  const settings = defaultSettings();
  const folder = new DiskFolder(root);
  const data = new MemoryFolder('data');
  const openProject = async () => {
    const one = new OpenProject(
      {
        id: 'test',
        root,
        isSample: false,
        folder,
        data,
        readGraph: readHere(folder),
        hide: () => settings.files.hide,
        trash: async () => {},
      },
      emitter,
    );
    await one.start();
    return one;
  };
  let project = await openProject();
  const make = () =>
    createDebugService({ emitter, project: () => project, root: () => root, settings: () => settings, data });
  let debug = make();

  const lines: DebugLine[] = [];
  const states: DebugSession[] = [];
  const paths: SymbolId[][] = [];
  emitter.on('debug:lines', (some) => lines.push(...some));
  emitter.on('debug:changed', (session) => states.push(session));
  emitter.on('debug:path', ({ symbols }) => paths.push(symbols));

  const until = async <T>(
    what: string,
    look: () => T | undefined | false | null | Promise<T | undefined | false | null>,
    ms = 15_000,
  ) => {
    const end = Date.now() + ms;
    for (;;) {
      const found = await look();
      if (found) return found;
      if (Date.now() > end) {
        const last = states.at(-1);
        throw new Error(
          `Waited too long for ${what}. ${JSON.stringify({ last, lines: lines.map((l) => l.text).slice(-20) })}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  };
  const find = async (id: string) => (await debug.sessions()).find((s) => s.id === id);
  const world = {
    root,
    settings,
    emitter,
    lines,
    states,
    paths,
    until,
    get debug() {
      return debug;
    },
    text: () => lines.map((line) => line.text),
    /** The line that says `// name` at its end. */
    line: (file: string, name: string) => {
      const at = (files[file] as string)
        .split('\n')
        .findIndex((line) => line.trimEnd().endsWith(`// ${name}`));
      if (at === -1) throw new Error(`No "// ${name}" in ${file}`);
      return at + 1;
    },
    stopAt: (file: string, name: string, more: { when?: string; log?: string; after?: number } = {}) =>
      debug.setBreakpoint({ path: file, line: world.line(file, name), ...more }),
    start: (input: DebugStart) => debug.start(input),
    /** Waits until it stands still somewhere else than before. */
    paused: async (id: string) => {
      const session = await until('a stop', async () => {
        const one = await find(id);
        if (one?.state === 'ended')
          throw new Error(`It ended with ${one.exitCode}. ${world.text().slice(-20).join('\n')}`);
        return one?.state === 'paused' && one;
      });
      return session.paused as NonNullable<DebugSession['paused']>;
    },
    ended: async (id: string) =>
      until('the end', async () => ((await find(id))?.state === 'ended' ? find(id) : null)),
    /** Goes one step and waits for where that leads. */
    step: async (id: string, kind: 'over' | 'into' | 'out') => {
      await debug.step(id, kind);
      return world.paused(id);
    },
    goOn: async (id: string) => {
      await debug.goOn(id);
    },
    /** Name and value of everything in the scopes that are open. */
    values: async (id: string, frame = 0) => {
      const [scopes] = [await debug.scopes(id, (await debug.stack(id))[frame]?.id as string)];
      const all: Record<string, DebugValue> = {};
      for (const scope of scopes.filter((s) => s.open).reverse()) {
        for (const value of (await debug.inside(id, scope.ref)).values) all[value.name] = value;
      }
      return all;
    },
    inside: async (id: string, value: DebugValue | undefined, from?: number, count?: number) => {
      const found = await debug.inside(id, value?.ref as string, from, count);
      return Object.fromEntries(found.values.map((one) => [one.name, one.value]));
    },
    /** Closes the project and opens it again, as if the app was started anew. */
    reopen: async () => {
      emitter.emit('projects:closed', { id: 'test' });
      await project.stop();
      project = await openProject();
      debug = make();
    },
    close: async () => {
      open.delete(world.close);
      await debug.stopAll();
      await project.stop();
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    },
  };
  open.add(world.close);
  return world;
}
/** Whether a program is still there. */
export const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
