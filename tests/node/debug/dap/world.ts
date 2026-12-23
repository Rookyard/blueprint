/** A project on disk, and somebody who watches what a debugger tells. */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { overheard } from '../../../../src/main/debug/dap/client';
import type {
  DebugDriver,
  DebugProject,
  DriverBreakpoint,
  DriverEvents,
  DriverPause,
  DriverSession,
} from '../../../../src/main/debug/driver';
import { originOf } from '../../../../src/main/debug/places';
import type { DebugSession, DebugStart, DebugTarget, StopOnErrors } from '../../../../src/shared';

const folders: string[] = [];
const running: DriverSession[] = [];
/** What was said between the app and the debugger last. A failure on another computer can only be read. */
let talk: string[] = [];
overheard.take = (way, message) => {
  // Not the environment: a computer that only runs tests has secrets in there, and its logs are read.
  const text = JSON.stringify(message, (key, value) => (key === 'env' ? undefined : value));
  talk.push(`${way} ${text.slice(0, 400)}`);
  if (talk.length > 40) talk.shift();
};
afterEach(async () => {
  await Promise.all(running.splice(0).map((session) => session.stop().catch(() => {})));
  for (const folder of folders.splice(0))
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 5 });
});

export async function makeProject(files: Record<string, string>): Promise<DebugProject> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'blueprint-dap-')));
  folders.push(root);
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
  return {
    root,
    read: (file) => fs.readFile(path.join(root, file), 'utf8').catch(() => null),
    files: async () =>
      (await fs.readdir(root, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')),
    graph: () => Promise.reject(new Error('Not needed here')),
  };
}

export type Line = Parameters<DriverEvents['line']>[0];
export interface Watched {
  session: DriverSession;
  lines: Line[];
  threads: DebugSession['threads'];
  /** The last thing told about each breakpoint, and how often it was reached. */
  breakpoints: Map<string, { state: string; why?: string; line?: number; hits: number }>;
  runs: number;
  /** The next pause nobody has waited for yet. Fails when the program ends first. */
  pause(): Promise<DriverPause>;
  end(): Promise<number | null>;
  said(text: string): Promise<Line>;
  /** Everything printed so far. */
  text(kind?: Line['kind']): string;
}
export const PATIENCE = 40_000;

export async function watch(
  driver: DebugDriver,
  project: DebugProject,
  target: DebugTarget | null,
  options: {
    input?: DebugStart;
    breakpoints?: Record<string, DriverBreakpoint[]>;
    stopOnErrors?: StopOnErrors;
    skip?(file: string): boolean;
  } = {},
): Promise<Watched> {
  const pauses: DriverPause[] = [];
  talk = [];
  const told = () => `${watched.text()}\n\nWhat was said last:\n${talk.join('\n')}`;
  const wake = new Set<() => void>();
  const happened = () => {
    for (const again of [...wake]) again();
  };
  let ended: { code: number | null } | null = null;
  const until = <T>(what: string, look: () => T | undefined): Promise<T> =>
    new Promise((resolve, reject) => {
      const done = () => {
        wake.delete(check);
        clearTimeout(timer);
      };
      const check = () => {
        const found = look();
        if (found !== undefined) {
          done();
          resolve(found);
        } else if (ended && what !== 'end') {
          done();
          reject(new Error(`It ended with ${ended.code} before: ${what}\n${told()}`));
        }
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(`Too late: ${what}\n${told()}`));
      }, PATIENCE);
      wake.add(check);
      check();
    });
  const watched: Omit<Watched, 'session'> = {
    lines: [],
    threads: [],
    breakpoints: new Map(),
    runs: 0,
    pause: () => until('a pause', () => pauses.shift()),
    end: () => until('end', () => ended ?? undefined).then(({ code }) => code),
    said: (text) => until(`"${text}"`, () => watched.lines.find((line) => line.text.includes(text))),
    text: (kind) =>
      watched.lines
        .filter((line) => !kind || line.kind === kind)
        .map((line) => line.text)
        .join('\n'),
  };
  const session = await driver.start(
    {
      input: { targetId: target?.id, ...options.input },
      target,
      root: project.root,
      breakpoints: new Map(
        Object.entries(options.breakpoints ?? {}).map(([file, list]) => [
          path.join(project.root, file),
          list,
        ]),
      ),
      stopOnErrors: options.stopOnErrors ?? 'uncaught',
      skip: options.skip ?? ((file) => originOf(project.root, file).from !== 'project'),
    },
    {
      running: () => {
        watched.runs++;
      },
      paused: (pause) => {
        pauses.push(pause);
        happened();
      },
      threads: (list) => {
        watched.threads = list;
        happened();
      },
      line: (line) => {
        watched.lines.push(line);
        happened();
      },
      breakpoint: (id, { hit, ...state }) => {
        const before = watched.breakpoints.get(id);
        watched.breakpoints.set(id, { ...before, ...state, hits: (before?.hits ?? 0) + (hit ? 1 : 0) });
        happened();
      },
      ended: (code) => {
        if (ended) throw new Error('It ended twice');
        ended = { code };
        happened();
      },
    },
  );
  running.push(session);
  return Object.assign(watched, { session });
}

/** Counts from 1. */
export const lineOf = (text: string, part: string) => {
  const at = text.split('\n').findIndex((line) => line.includes(part));
  if (at < 0) throw new Error(`Not in there: ${part}`);
  return at + 1;
};
/** What's in the first scope, by name. */
export async function local(session: DriverSession, frame = 0, scope = 0) {
  const frameId = (await session.stack())[frame]?.id ?? '';
  const ref = (await session.scopes(frameId))[scope]?.ref ?? '';
  const { values } = await session.inside(ref, 0, 100);
  return { frameId, ref, values, by: (name: string) => values.find((value) => value.name === name) };
}
