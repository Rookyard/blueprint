/**
 * Starts programs under a debugger and follows them step by step. Each language has a driver that knows
 * how; this keeps what a person sees: their programs, their breakpoints, the lines a program writes and
 * the way it took through the project.
 */
import { promises as fs } from 'node:fs';
import { nextPath } from '../../core/debug/path';
import type { Emitter } from '../../core/emitter';
import { type Folder, toText } from '../../core/platform';
import type { OpenProject } from '../../core/project';
import {
  AppError,
  type Breakpoint,
  baseName,
  type DebugApi,
  type DebugFrame,
  type DebugLine,
  type DebugPause,
  type DebugSession,
  type DebugStart,
  type DebugTarget,
  type DebugValue,
  extensionOf,
  newId,
  type ProjectPath,
  type Settings,
  type StepKind,
  type StopOnErrors,
  type SymbolId,
} from '../../shared';
import { JsonFile } from '../json-file';
import {
  cppDriver,
  csharpDriver,
  goDriver,
  pythonDriver,
  rubyDriver,
  rustDriver,
  swiftDriver,
  zigDriver,
} from './dap';
import type {
  DebugDriver,
  DebugProject,
  DriverBreakpoint,
  DriverEvents,
  DriverPause,
  DriverSession,
} from './driver';
import { nodeDriver } from './node';
import { fullPath, originOf } from './places';

/** Every language that can be debugged. Another one only has to be added here. */
export const DRIVERS: DebugDriver[] = [
  nodeDriver,
  pythonDriver,
  goDriver,
  rustDriver,
  cppDriver,
  zigDriver,
  swiftDriver,
  csharpDriver,
  rubyDriver,
];

export interface DebugParts {
  emitter: Emitter;
  project: () => OpenProject | null;
  root: () => string | null;
  settings: () => Settings;
  /** Where breakpoints are kept, by project. */
  data: Folder;
  drivers?: DebugDriver[];
}

/** What's kept for a project, in the app's own folder. */
interface Kept {
  breakpoints: Breakpoint[];
  stopOnErrors: StopOnErrors;
}
/** The open project, as the debugger sees it. */
interface Place {
  project: OpenProject;
  /** Without links in it, because that's how programs see their own files. Null for the sample. */
  root: string | null;
  file: JsonFile<Kept>;
  kept: Kept;
}
type PointState = Pick<Breakpoint, 'state' | 'why' | 'hits'>;
interface Run {
  info: DebugSession;
  root: string;
  driver: Promise<DriverSession>;
  events: DriverEvents;
  points: Map<string, PointState>;
  pauses: Map<string, DebugPause>;
  /** Counts everything that happens to a thread, so an answer that comes too late is noticed. */
  turns: Map<string, number>;
  lines: DebugLine[];
  /** Lines that weren't sent yet. */
  waiting: Array<Omit<DebugLine, 'n' | 'sessionId'>>;
  n: number;
  stops: number;
  /** When the last step was asked for. 0 when something else came after it. */
  stepped: number;
  /** One after the other, because keys are quicker than programs. */
  moving: Promise<unknown>;
  landing: Set<() => void>;
  path: SymbolId[];
  timers: { lines?: NodeJS.Timeout; running?: NodeJS.Timeout };
  over: Promise<void>;
  end(): void;
  /** Taken off the list. Nobody wants to hear from it anymore. */
  gone: boolean;
}

const MOST_LINES = 5000;
/** As many lines go to the window at once. A program that writes more is too fast to read anyway. */
const AT_ONCE = 500;
const LONGEST_LINE = 10_000;
/** What takes longer is a program that runs, and not a step on its way. */
const LONGEST_STEP = 1500;
const LARGEST_FILE = 2 * 1024 * 1024;
const LANGUAGE_OF: Record<string, DebugTarget['language']> = {
  py: 'python',
  go: 'go',
  rs: 'rust',
  rb: 'ruby',
  zig: 'zig',
  swift: 'swift',
  cs: 'csharp',
  fs: 'csharp',
  ...Object.fromEntries(
    ['c', 'cc', 'cpp', 'cxx', 'h', 'hpp', 'hh'].map((ending) => [ending, 'cpp' as const]),
  ),
};
const STATES = ['set', 'never', 'waiting'] as const;

const parseKept = (raw: unknown): Kept => {
  const { breakpoints, stopOnErrors } = (raw ?? {}) as Partial<Record<keyof Kept, unknown>>;
  const list = Array.isArray(breakpoints) ? (breakpoints as Breakpoint[]) : [];
  return {
    breakpoints: list.filter(
      (b) => b && typeof b.id === 'string' && typeof b.path === 'string' && b.line >= 1,
    ),
    stopOnErrors: stopOnErrors === 'all' || stopOnErrors === 'never' ? stopOnErrors : 'uncaught',
  };
};
const forDriver = ({ id, line, when, log, after }: Breakpoint): DriverBreakpoint => ({
  id,
  line,
  ...(when ? { when } : {}),
  ...(log ? { log } : {}),
  ...(after ? { after } : {}),
});
const soon = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

export type DebugService = DebugApi & { stopAll(): Promise<void> };
export const createDebugService = (parts: DebugParts): DebugService => new Service(parts);

class Service implements DebugService {
  private runs: Run[] = [];
  private here: { of: OpenProject; place: Promise<Place> } | null = null;
  private telling: NodeJS.Timeout | null = null;
  private drivers: DebugDriver[];

  constructor(private parts: DebugParts) {
    this.drivers = parts.drivers ?? DRIVERS;
    parts.emitter.on('projects:closed', () => {
      const runs = this.runs;
      this.runs = [];
      this.here = null;
      for (const run of runs) void this.leave(run);
    });
  }

  private async place(): Promise<Place> {
    const project = this.parts.project();
    if (!project) throw new AppError('no-project', 'Open a project first.');
    if (this.here?.of === project) return this.here.place;
    const read = async (): Promise<Place> => {
      const root = project.root ?? this.parts.root();
      const file = new JsonFile(project.data, 'breakpoints.json', parseKept);
      const [real, kept] = await Promise.all([
        root ? fs.realpath(root).catch(() => root) : null,
        file.read(),
      ]);
      return { project, root: real, file, kept };
    };
    this.here = { of: project, place: read() };
    return this.here.place;
  }
  private look({ project }: Place, root: string): DebugProject {
    let files: Promise<string[]> | null = null;
    return {
      root,
      read: async (path) => {
        const bytes = await project.folder.read(path, LARGEST_FILE).catch(() => null);
        return bytes ? toText(bytes) : null;
      },
      files: () => {
        files ??= project.files.all();
        return files;
      },
      graph: () => project.graph.get(),
    };
  }
  private run(id: string): Run {
    const run = this.runs.find(({ info }) => info.id === id);
    if (!run) throw new AppError('session-gone', "That program isn't here anymore.");
    return run;
  }
  private alive(id: string): Run {
    const run = this.run(id);
    if (run.info.state === 'ended') throw new AppError('ended', 'That program has ended.', 'Start it again.');
    return run;
  }

  // Finding and starting

  async targets(): Promise<DebugTarget[]> {
    const place = await this.place();
    if (!place.root) return [];
    const project = this.look(place, place.root);
    const [files, ...found] = await Promise.all([
      project.files().catch(() => [] as string[]),
      ...this.drivers.map(async (driver) => {
        const list = await driver.find(project).catch((error) => {
          console.error(`[debug] Looking for ${driver.language} went wrong.`, error);
          return [];
        });
        return { language: driver.language, list };
      }),
    ]);
    // The language that most of the project is written in comes first.
    const count = new Map<string, number>();
    for (const file of files) {
      const language =
        LANGUAGE_OF[extensionOf(file)] ?? (/\.([cm]?[jt]s|[jt]sx)$/.test(file) ? 'javascript' : '');
      count.set(language, (count.get(language) ?? 0) + 1);
    }
    return found
      .sort((a, b) => (count.get(b.language) ?? 0) - (count.get(a.language) ?? 0))
      .flatMap(({ list }) => list);
  }
  async targetFor(path: ProjectPath): Promise<DebugTarget | null> {
    const place = await this.place();
    if (!place.root) return null;
    const project = this.look(place, place.root);
    for (const driver of this.drivers) {
      const target = await driver.forFile(project, path).catch(() => null);
      if (target) return target;
    }
    return null;
  }
  private async choose(input: DebugStart): Promise<{ driver: DebugDriver; target: DebugTarget | null }> {
    const driverOf = (language: string) => {
      const driver = this.drivers.find((one) => one.language === language);
      if (!driver) throw new AppError('no-debugger', `There's no debugger for ${language} here.`);
      return driver;
    };
    if (input.port !== undefined) return { driver: driverOf(input.language ?? 'javascript'), target: null };
    let target: DebugTarget | null = null;
    if (input.targetId) {
      target = (await this.targets()).find(({ id }) => id === input.targetId) ?? null;
      // One that was found for a file isn't on the list of the project.
      if (!target) {
        const files = await (await this.place()).project.files.all();
        const path = files
          .filter((file) => input.targetId?.endsWith(file))
          .sort((a, b) => b.length - a.length)[0];
        const one = path ? await this.targetFor(path) : null;
        target = one?.id === input.targetId ? one : null;
      }
      if (!target)
        throw new AppError(
          'target-gone',
          "That's not in the project anymore.",
          'Pick something else to start.',
        );
    } else if (input.path) {
      target = await this.targetFor(input.path);
      if (!target) {
        throw new AppError(
          'cant-start',
          `${baseName(input.path)} isn't something that can be started.`,
          'Open a file with code, or pick a script.',
        );
      }
    }
    if (!target)
      throw new AppError('no-target', "There's nothing to start.", 'Pick a script or a file first.');
    return { driver: driverOf(target.language), target };
  }

  async sessions() {
    return this.runs.map(({ info }) => info);
  }
  async start(input: DebugStart): Promise<DebugSession> {
    const place = await this.place();
    const { root } = place;
    if (!root) {
      throw new AppError(
        'sample',
        "The practice project isn't on your disk, so it can't be started.",
        'Open a folder of your own.',
      );
    }
    const { driver, target } = await this.choose(input);
    if (this.parts.project() !== place.project) throw new AppError('no-project', 'The project was closed.');
    const points = new Map<string, DriverBreakpoint[]>();
    for (const point of place.kept.breakpoints) {
      if (!point.on) continue;
      const file = fullPath(root, point.path);
      points.set(file, [...(points.get(file) ?? []), forDriver(point)]);
    }
    // Counts are about the newest run.
    for (const old of this.runs) if (old.info.state === 'ended') old.points.clear();
    let end = () => {};
    const over = new Promise<void>((resolve) => {
      end = resolve;
    });
    const run: Run = {
      info: {
        id: newId('d'),
        start: input,
        title: target?.title ?? `Port ${input.port}`,
        language: driver.language,
        state: 'starting',
        threads: [],
        can: { setValue: true, conditions: true, logs: true },
      },
      root,
      driver: undefined as never,
      events: undefined as never,
      points: new Map(
        place.kept.breakpoints.filter(({ on }) => on).map(({ id }) => [id, { state: 'waiting' }]),
      ),
      pauses: new Map(),
      turns: new Map(),
      lines: [],
      waiting: [],
      n: 0,
      stops: 0,
      stepped: 0,
      moving: Promise.resolve(),
      landing: new Set(),
      path: [],
      timers: {},
      over,
      end,
      gone: false,
    };
    run.events = this.eventsOf(run, place);
    this.runs.push(run);
    this.changed(run);
    run.driver = driver.start(
      {
        input,
        target,
        root,
        breakpoints: points,
        stopOnErrors: place.kept.stopOnErrors,
        skip: (file) => this.parts.settings().debug.skipPackages && originOf(root, file).from !== 'project',
      },
      run.events,
    );
    try {
      const session = await run.driver;
      this.changed(run, { title: session.title, can: session.can });
    } catch (error) {
      run.end();
      this.drop(run);
      throw error;
    }
    this.tellBreakpoints();
    return run.info;
  }
  async again(sessionId: string): Promise<DebugSession> {
    const run = this.run(sessionId);
    const { start } = run.info;
    await this.halt(run);
    this.drop(run);
    return this.start(start);
  }
  async stop(sessionId: string) {
    await this.halt(this.run(sessionId));
  }
  async clear(sessionId: string) {
    const run = this.run(sessionId);
    await this.halt(run);
    this.drop(run);
  }
  async stopAll() {
    await Promise.all(this.runs.map((run) => this.halt(run)));
  }
  private async halt(run: Run) {
    if (run.info.state === 'ended') return;
    const session = await Promise.resolve(run.driver).catch(() => null);
    await Promise.race([session?.stop().catch(() => {}), soon(8000)]);
    await Promise.race([run.over, soon(1000)]);
    // It didn't say goodbye. Whatever it is, it's not something to look at anymore.
    this.ended(run, null);
  }
  private drop(run: Run) {
    if (run.gone) return;
    run.gone = true;
    clearTimeout(run.timers.lines);
    clearTimeout(run.timers.running);
    this.runs = this.runs.filter((one) => one !== run);
    this.parts.emitter.emit('debug:cleared', { sessionId: run.info.id });
    this.tellBreakpoints();
  }
  /** The project is closed, and its window with it. */
  private async leave(run: Run) {
    run.gone = true;
    clearTimeout(run.timers.lines);
    clearTimeout(run.timers.running);
    await this.halt(run);
  }

  // What a program tells

  private changed(run: Run, change: Partial<DebugSession> = {}) {
    // A new object each time, because the old one may be on its way to the window.
    const next = { ...run.info, ...change };
    if ('paused' in change && change.paused === undefined) delete next.paused;
    run.info = next;
    clearTimeout(run.timers.running);
    if (!run.gone) this.parts.emitter.emit('debug:changed', run.info);
  }
  private eventsOf(run: Run, place: Place): DriverEvents {
    const over = () => run.info.state === 'ended';
    return {
      running: (threadId) => {
        if (over()) return;
        for (const id of threadId ? [threadId] : [...run.pauses.keys(), '']) {
          run.turns.set(id, (run.turns.get(id) ?? 0) + 1);
          run.pauses.delete(id);
        }
        const other = [...run.pauses.values()].at(-1);
        if (other) return this.changed(run, { state: 'paused', paused: other });
        const wasPaused = run.info.state === 'paused';
        const now = { ...run.info, state: 'running' as const };
        delete now.paused;
        if (!wasPaused) return this.changed(run, { state: 'running', paused: undefined });
        // A step takes a moment, and the screen would only flicker.
        run.info = now;
        clearTimeout(run.timers.running);
        run.timers.running = setTimeout(() => this.changed(run), 90);
      },
      paused: (pause) => {
        if (over()) return;
        void this.paused(run, place, pause);
      },
      threads: (threads) => {
        if (over()) return;
        // While it steps, the pause that comes next tells about them too.
        const quiet = run.info.state === 'running' && run.timers.running !== undefined;
        if (quiet) run.info = { ...run.info, threads };
        else this.changed(run, { threads });
      },
      line: ({ file, line, text, ...rest }) => {
        const path = file ? originOf(run.root, file).path : undefined;
        const long = text.length - LONGEST_LINE;
        this.write(run, {
          ...rest,
          text:
            long > 0
              ? `${text.slice(0, LONGEST_LINE)}… (${long.toLocaleString('en-US')} more characters)`
              : text,
          ...(path && line ? { at: { path, line } } : {}),
        });
      },
      breakpoint: (id, { line, hit, hits, state, why }) => {
        const point = place.kept.breakpoints.find((one) => one.id === id);
        if (!point || over()) return;
        const before = run.points.get(id);
        let reason = why ?? (before?.state === state ? before.why : undefined);
        if (state === 'set' && line !== undefined && line > point.line) {
          const taken = place.kept.breakpoints.some((b) => b.path === point.path && b.line === line);
          reason = taken
            ? `Nothing runs on this line. It stops on line ${line}.`
            : `Moved here from line ${point.line}, where nothing runs.`;
          if (!taken) {
            point.line = line;
            void this.save(place);
          }
        }
        const count = hits ?? (before?.hits ?? 0) + (hit ? 1 : 0);
        run.points.set(id, {
          state,
          ...(reason ? { why: reason } : {}),
          ...(count > 0 ? { hits: count } : {}),
        });
        this.tellBreakpoints();
      },
      ended: (code) => this.ended(run, code),
    };
  }
  private ended(run: Run, exitCode: number | null) {
    if (run.info.state === 'ended') return;
    this.send(run);
    run.pauses.clear();
    // Only how often each was reached is still worth knowing.
    for (const [id, { hits }] of run.points) hits ? run.points.set(id, { hits }) : run.points.delete(id);
    this.changed(run, { state: 'ended', paused: undefined, threads: [], exitCode });
    for (const land of run.landing) land();
    this.tellPath(run, []);
    this.tellBreakpoints();
    run.end();
  }
  private async paused(run: Run, place: Place, pause: DriverPause) {
    const { threadId } = pause;
    const turn = (run.turns.get(threadId) ?? 0) + 1;
    run.turns.set(threadId, turn);
    const late = () => run.turns.get(threadId) !== turn || run.info.state === 'ended';
    const session = await Promise.resolve(run.driver).catch(() => null);
    if (!session || late()) return;
    const frames = await this.framesOf(run, place, session, threadId).catch(() => []);
    if (late()) return;
    this.send(run);
    const top = frames.find((frame) => frame.from === 'project' && !frame.earlier);
    const full: DebugPause = {
      ...pause,
      n: ++run.stops,
      ...(top?.path
        ? {
            at: {
              path: top.path,
              line: top.line,
              column: top.column,
              ...(top.symbolId ? { symbolId: top.symbolId } : {}),
            },
          }
        : {}),
    };
    run.pauses.delete(threadId);
    run.pauses.set(threadId, full);
    this.changed(run, { state: 'paused', paused: full });
    for (const land of run.landing) land();
    const way = frames.flatMap(({ symbolId }) => (symbolId ? [symbolId] : [])).reverse();
    this.tellPath(run, nextPath(run.path, way, pause.why === 'step' ? 'step' : 'other'));
  }
  private tellPath(run: Run, path: SymbolId[]) {
    if (path === run.path || (path.length === 0 && run.path.length === 0)) return;
    run.path = path;
    if (!run.gone) this.parts.emitter.emit('debug:path', { sessionId: run.info.id, symbols: path });
  }

  // Lines

  private write(run: Run, line: Omit<DebugLine, 'n' | 'sessionId'>) {
    run.waiting.push(line);
    if (run.waiting.length > AT_ONCE * 20)
      run.waiting.splice(0, AT_ONCE * 10, leftOut(AT_ONCE * 10, run.waiting));
    // Slower while it's a flood, so the window has time for the person.
    run.timers.lines ??= setTimeout(() => this.send(run), run.waiting.length > AT_ONCE ? 250 : 50);
  }
  private send(run: Run) {
    clearTimeout(run.timers.lines);
    run.timers.lines = undefined;
    let fresh = run.waiting;
    run.waiting = [];
    if (fresh.length === 0) return;
    const many = fresh.length - AT_ONCE;
    if (many > 0) fresh = [leftOut(many, fresh), ...fresh.slice(-AT_ONCE)];
    const lines = fresh.map((line): DebugLine => ({ ...line, sessionId: run.info.id, n: ++run.n }));
    run.lines.push(...lines);
    if (run.lines.length > MOST_LINES) run.lines.splice(0, run.lines.length - MOST_LINES);
    if (!run.gone) this.parts.emitter.emit('debug:lines', lines);
  }
  async lines(sessionId: string, after = 0) {
    const run = this.run(sessionId);
    this.send(run);
    return run.lines.filter(({ n }) => n > after);
  }
  async type(sessionId: string, text: string) {
    const run = this.alive(sessionId);
    const typed = (await run.driver).type(text);
    this.write(run, { kind: 'asked', text: text.replace(/\r?\n$/, '') });
    this.send(run);
    await typed;
  }

  // Moving

  async pause(sessionId: string) {
    await (await this.alive(sessionId).driver).pause();
  }
  async goOn(sessionId: string) {
    const run = this.alive(sessionId);
    await this.moved(run, undefined, (session, thread) => session.goOn(thread));
  }
  async step(sessionId: string, kind: StepKind, threadId?: string) {
    const run = this.alive(sessionId);
    await this.moved(run, threadId, (session, thread) => session.step(kind, thread), true);
  }
  private moved(
    run: Run,
    chosen: string | undefined,
    move: (session: DriverSession, threadId?: string) => Promise<void>,
    isStep = false,
  ): Promise<void> {
    const before = run.moving;
    const going = (async () => {
      await before;
      // Pressed right behind a step: it's about where that one leads.
      await this.landed(run);
      if (run.info.state === 'ended') return;
      const threadId = chosen ?? run.info.paused?.threadId;
      const turn = run.turns.get(threadId ?? '');
      run.stepped = isStep ? Date.now() : 0;
      await move(await run.driver, threadId);
      // Nothing says anymore that it stands where it stood, also when a debugger is slow to tell.
      if (threadId && run.turns.get(threadId) === turn) run.events.running(threadId);
    })();
    run.moving = going.catch(() => {});
    return going;
  }
  private async landed(run: Run) {
    const left = run.stepped + LONGEST_STEP - Date.now();
    if (run.pauses.size > 0 || run.info.state === 'ended' || left <= 0) return;
    let land = () => {};
    const stop = new Promise<void>((resolve) => {
      land = resolve;
    });
    run.landing.add(land);
    await Promise.race([stop, soon(left)]);
    run.landing.delete(land);
  }
  async runTo(sessionId: string, path: ProjectPath, line: number) {
    const run = this.alive(sessionId);
    await (await run.driver).runTo(fullPath(run.root, path), line);
  }

  // Looking

  private async framesOf(run: Run, place: Place, session: DriverSession, threadId?: string) {
    const frames = await session.stack(threadId);
    return Promise.all(
      frames.map(async ({ file, system, ...frame }): Promise<DebugFrame> => {
        const origin = originOf(run.root, file, system);
        const symbolId = origin.path
          ? await place.project.graph.symbolAt(origin.path, frame.line, frame.column).catch(() => null)
          : null;
        return { ...frame, ...origin, ...(symbolId ? { symbolId } : {}) };
      }),
    );
  }
  async stack(sessionId: string, threadId?: string) {
    const run = this.alive(sessionId);
    return this.framesOf(run, await this.place(), await run.driver, threadId ?? run.info.paused?.threadId);
  }
  async scopes(sessionId: string, frameId: string) {
    return (await this.alive(sessionId).driver).scopes(frameId);
  }
  async inside(sessionId: string, ref: string, from = 0, count = 100) {
    return (await this.alive(sessionId).driver).inside(
      ref,
      Math.max(0, from),
      Math.min(1000, Math.max(1, count)),
    );
  }
  async setValue(sessionId: string, ref: string, name: string, value: string) {
    return (await this.alive(sessionId).driver).setValue(ref, name, value);
  }
  async evaluate(
    sessionId: string,
    text: string,
    options: { frameId?: string; look?: boolean } = {},
  ): Promise<DebugValue> {
    const run = this.alive(sessionId);
    const session = await run.driver;
    if (options.look) return session.evaluate(text, options);
    // A question a person typed is part of what's written, with its answer.
    this.write(run, { kind: 'asked', text });
    this.send(run);
    try {
      const value = await session.evaluate(text, options);
      this.write(run, { kind: 'answer', text: value.value, value });
      return value;
    } catch (error) {
      this.write(run, { kind: 'problem', text: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      this.send(run);
    }
  }

  // Breakpoints

  private save({ file, kept }: Place) {
    return file.write(kept).catch((error) => console.error("[debug] Breakpoints couldn't be kept.", error));
  }
  private listed(place: Place): Breakpoint[] {
    return place.kept.breakpoints.map((point) => {
      const known = this.runs.map((run) => run.points.get(point.id)).filter((one) => one !== undefined);
      const best = STATES.map((state) => known.find((one) => one.state === state)).find(Boolean);
      const hits = known.reduce((sum, one) => sum + (one.hits ?? 0), 0);
      return {
        ...point,
        ...(best?.state ? { state: best.state } : {}),
        ...(best?.why ? { why: best.why } : {}),
        ...(hits > 0 ? { hits } : {}),
      };
    });
  }
  /** One in a loop is reached thousands of times a second. Nobody needs to hear of each. */
  private tellBreakpoints() {
    this.telling ??= setTimeout(() => {
      this.telling = null;
      const now = this.here;
      if (!now) return;
      void now.place.then((place) => {
        if (this.here === now) this.parts.emitter.emit('debug:breakpoints', this.listed(place));
      });
    }, 40);
  }
  /** Saves, and lets every running program know. */
  private async apply(place: Place, paths: Iterable<ProjectPath>) {
    const saved = this.save(place);
    this.tellBreakpoints();
    const told: Array<Promise<unknown>> = [];
    for (const run of this.runs) {
      if (run.info.state === 'ended') continue;
      for (const path of new Set(paths)) {
        const on = place.kept.breakpoints.filter((point) => point.path === path && point.on);
        for (const point of place.kept.breakpoints)
          if (point.path === path && !point.on) run.points.delete(point.id);
        for (const { id } of on) if (!run.points.has(id)) run.points.set(id, { state: 'waiting' });
        told.push(
          run.driver
            .then((session) => session.setBreakpoints(fullPath(run.root, path), on.map(forDriver)))
            .catch(() => {}),
        );
      }
    }
    await Promise.all([saved, Promise.race([Promise.all(told), soon(1500)])]);
  }
  async breakpoints() {
    if (!this.parts.project()) return [];
    return this.listed(await this.place());
  }
  async setBreakpoint(input: Parameters<DebugApi['setBreakpoint']>[0]): Promise<Breakpoint> {
    const place = await this.place();
    const list = place.kept.breakpoints;
    const line = Math.floor(input.line);
    if (!(line >= 1)) throw new AppError('bad-line', "That line doesn't exist.");
    const old =
      list.find(({ id }) => id === input.id) ?? list.find((b) => b.path === input.path && b.line === line);
    const point: Breakpoint = {
      id: old?.id ?? input.id ?? newId('b'),
      path: input.path,
      line,
      on: input.on ?? old?.on ?? true,
      ...(input.when?.trim() ? { when: input.when.trim() } : {}),
      ...(input.log?.trim() ? { log: input.log } : {}),
      ...(input.after && input.after > 1 ? { after: Math.floor(input.after) } : {}),
    };
    // Two on one line can't be told apart, so the one that was changed last stays.
    place.kept.breakpoints = [
      ...list.filter((b) => b !== old && !(b.path === point.path && b.line === point.line)),
      point,
    ].sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1));
    await this.apply(place, [point.path, ...(old ? [old.path] : [])]);
    return this.listed(place).find(({ id }) => id === point.id) ?? point;
  }
  async removeBreakpoint(id: string) {
    const place = await this.place();
    const point = place.kept.breakpoints.find((one) => one.id === id);
    if (!point) return;
    place.kept.breakpoints = place.kept.breakpoints.filter((one) => one !== point);
    await this.apply(place, [point.path]);
  }
  async removeAllBreakpoints() {
    const place = await this.place();
    const paths = place.kept.breakpoints.map(({ path }) => path);
    place.kept.breakpoints = [];
    await this.apply(place, paths);
  }
  async moveBreakpoints(path: ProjectPath, moves: Array<{ id: string; line: number }>) {
    const place = await this.place();
    const lines = new Map(moves.map(({ id, line }) => [id, Math.max(1, Math.floor(line))]));
    let any = false;
    for (const point of place.kept.breakpoints) {
      const line = lines.get(point.id);
      if (line === undefined || line === point.line || point.path !== path) continue;
      point.line = line;
      any = true;
    }
    if (!any) return;
    void this.save(place);
    this.tellBreakpoints();
    // What runs now was made from the old text, so its breakpoints stay where they are.
    const on = place.kept.breakpoints.filter((point) => point.path === path && point.on).map(forDriver);
    for (const run of this.runs) {
      if (run.info.state === 'ended') continue;
      void run.driver.then((session) => session.linesMoved?.(fullPath(run.root, path), on)).catch(() => {});
    }
  }
  async stopOnErrors(when?: StopOnErrors): Promise<StopOnErrors> {
    const place = await this.place();
    if (when && when !== place.kept.stopOnErrors) {
      place.kept.stopOnErrors = when;
      const alive = this.runs.filter(({ info }) => info.state !== 'ended');
      const told = alive.map((run) =>
        run.driver.then((session) => session.setStopOnErrors(when)).catch(() => {}),
      );
      await Promise.all([this.save(place), Promise.race([Promise.all(told), soon(1500)])]);
    }
    return place.kept.stopOnErrors;
  }
}

/** Stands for lines nobody could have read. Counts those that were left out before, too. */
function leftOut(
  count: number,
  of: Array<{ kind: string; text: string }>,
): Omit<DebugLine, 'n' | 'sessionId'> {
  const before =
    of[0]?.kind === 'app'
      ? Number(/^([\d,]+) lines left out/.exec(of[0].text)?.[1]?.replaceAll(',', '') ?? 0)
      : 0;
  const all = (count + Math.max(0, before - 1)).toLocaleString('en-US');
  return {
    kind: 'app',
    text: `${all} lines left out, because the program writes faster than anyone can read.`,
  };
}
