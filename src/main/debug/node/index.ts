/**
 * Debugs programs that run in Node, also when a script starts Node inside Node inside Node. Each of them
 * is a thread, and so is each of its workers. Nothing here ever connects to another computer.
 */
import path from 'node:path';
import {
  AppError,
  type DebugSession,
  type DebugValue,
  type StepKind,
  type StopOnErrors,
} from '../../../shared';
import { findProgram, readEnv, thisComputer } from '../../agents/find';
import { launch, programEnv, type Running, runOnce } from '../../agents/launch';
import { endAll, familyOf } from '../../family';
import { shellNodeOptions } from '../../login-shell';
import type {
  DebugDriver,
  DriverBreakpoint,
  DriverEvents,
  DriverFrame,
  DriverScope,
  DriverSession,
  DriverStart,
} from '../driver';
import { type Meeting, openMeeting } from './hook';
import { fileKey } from './maps';
import { LASTING, OpenedValues } from './opened';
import { Output } from './output';
import { askPort, connect, type Line } from './socket';
import { Talk } from './talk';
import { findTargets, planFor, targetForFile } from './targets';
import { type Frame, type PointState, Thread, type ThreadEvents, Thrown } from './thread';

/** Steps go around these when the person wants to stay in their own code. */
const PACKAGES = ['[\\\\/]node_modules[\\\\/]', '^node:'];
const OURS = '[\\\\/]debug-[0-9a-f]{8}-[^\\\\/]+[\\\\/]hook\\.cjs$';
/** After this long without a stop, someone who pressed pause wonders. */
const WAITS = 900;

export const nodeDriver: DebugDriver = {
  language: 'javascript',
  find: findTargets,
  forFile: targetForFile,
  async start(start, events) {
    const session = new NodeSession(start, events);
    await (start.input.port === undefined ? session.launch() : session.join(start.input.port));
    return session;
  },
};

const versions = new Map<string, Promise<[number, number]>>();
/** Which Node this is. It's the person's own program, so asking it is safe. */
function versionOf(node: string, env: Record<string, string>): Promise<[number, number]> {
  const known = versions.get(node);
  if (known) return known;
  const asked = runOnce({ file: node, args: ['--version'], cwd: path.dirname(node), env }).then(
    ({ output }) => {
      const found = /v(\d+)\.(\d+)/.exec(output);
      if (!found) versions.delete(node);
      return found
        ? ([Number(found[1]), Number(found[2])] as [number, number])
        : ([0, 0] as [number, number]);
    },
  );
  versions.set(node, asked);
  // Someone may update Node while the app is open.
  setTimeout(() => versions.delete(node), 60_000).unref();
  return asked;
}

class NodeSession implements DriverSession {
  title: string;
  can: DebugSession['can'] = { setValue: true, conditions: true, logs: true };
  private threads = new Map<string, Thread>();
  private lines = new Map<string, Line>();
  /** Programs of threads, to end them right where they stand. */
  private pids = new Map<string, number>();
  private points: Map<string, { file: string; list: DriverBreakpoint[] }>;
  private states = new Map<string, Map<string, PointState>>();
  private frames = new Map<string, { thread: Thread; frame: Frame; top: boolean }>();
  private shown = new Map<Thread, { of: object; list: DriverFrame[] }>();
  private current: Thread | null = null;
  private opened = new OpenedValues();
  private output: Output;
  private program: Running | null = null;
  private meeting: Meeting | null = null;
  private errors: StopOnErrors;
  private beginning: boolean;
  private lastFrame = 0;
  private lastThread = 0;
  private over = false;
  private stopped = false;
  private setting: Promise<void> = Promise.resolve();

  constructor(
    private start: DriverStart,
    private events: DriverEvents,
  ) {
    const { input, target } = start;
    this.title = target?.title ?? (input.port === undefined ? 'Node' : `Port ${input.port}`);
    this.points = new Map([...start.breakpoints].map(([file, list]) => [fileKey(file), { file, list }]));
    this.errors = start.stopOnErrors;
    this.beginning = input.stopAtStart === true;
    this.output = new Output(
      events.line,
      this.opened,
      input.port !== undefined,
      (on) => this.program?.hold(on),
      async () => {
        await Promise.all([...this.threads.values()].map((thread) => thread.heardAll()));
      },
    );
  }

  // Beginning and ending

  async launch() {
    const { input, target, root } = this.start;
    const noTarget = new AppError('no-target', "There's nothing to start.", 'Pick a script or a file first.');
    if (!target) throw noTarget;
    const windows = process.platform === 'win32';
    const node = await findProgram([windows ? 'node.exe' : 'node']);
    if (!node) {
      throw new AppError(
        'not-installed',
        "Node isn't installed on this computer.",
        'Get it from nodejs.org, then try again.',
      );
    }
    const plain = await programEnv();
    const plan = await planFor(root, target.id, await versionOf(node, plain));
    const file = plan.program === 'node' ? node : await findProgram([plan.program]);
    if (!file) {
      throw new AppError(
        'not-installed',
        `This project uses ${plan.program}, and that isn't installed on this computer.`,
        `Run "npm install -g ${plan.program}" in the terminal.`,
      );
    }
    this.meeting = await openMeeting((hello) => {
      const name = nameOf(hello.script, root);
      void this.meet(hello.port, hello.id, name, hello.pid);
    });
    const theirs =
      input.env?.NODE_OPTIONS ?? readEnv(thisComputer.env, 'NODE_OPTIONS') ?? shellNodeOptions ?? '';
    const env = {
      ...plain,
      ...input.env,
      // One debugger at a time: the options of another would open a second one, or wait for it.
      NODE_OPTIONS: `${this.meeting.options} ${theirs.replace(/--inspect\S*/g, '')}`.trim(),
    };
    const more = input.args ?? [];
    const args = [...plan.args, ...(plan.program === 'npm' && more.length > 0 ? ['--'] : []), ...more];
    try {
      this.program = await launch({
        file,
        args,
        cwd: plan.cwd,
        env,
        onText: (text, from) => this.output.text(text, from),
      });
    } catch (error) {
      await this.meeting.close();
      throw error;
    }
    this.events.running();
    void this.program.ended.then(async ({ code, signal }) => {
      await this.output.flush(true);
      if (signal && !this.stopped) {
        this.events.line({
          kind: 'problem',
          text: `The program was ended from outside, or it crashed (${signal}).`,
        });
      }
      this.end(code ?? 1);
    });
  }
  /** Joins one that's running already. */
  async join(port: number) {
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      throw new AppError('bad-port', `${port} isn't a port.`, 'It has to be a number from 1 to 65535.');
    }
    const found = await askPort(port);
    const [first] = found;
    if (!first) {
      throw new AppError(
        'no-debugger',
        `No program is waiting for a debugger on port ${port}.`,
        'Start it with node --inspect.',
      );
    }
    const script = scriptOf(first.url) || first.title;
    const name = script
      ? nameOf(realPlace(script, this.start.root).replaceAll('\\', '/'), this.start.root)
      : `port ${port}`;
    this.title = `${name} on port ${port}`;
    if (!(await this.meet(port, first.id, name))) {
      throw new AppError(
        'no-debugger',
        `The program on port ${port} didn't let the debugger in.`,
        'Another one may be connected to it.',
      );
    }
    this.events.running();
  }

  private async meet(port: number, address: string, name: string, pid?: number): Promise<boolean> {
    const id = `t${++this.lastThread}`;
    const talk = new Talk((text) => this.lines.get(id)?.send(text), true);
    const thread = this.thread(id, name, talk);
    let line: Line | null = null;
    for (let tries = 0; !line && tries < 3 && !this.over; tries++) {
      line = await connect(port, address, {
        message: (text) => talk.heard(text),
        closed: () => this.left(thread),
      }).catch(() => null);
    }
    if (!line || this.over) {
      line?.close();
      // It waits for us. Without a debugger it would do so forever.
      if (pid !== undefined && !this.over) {
        this.events.line({
          kind: 'problem',
          text: `${name} started, but the debugger couldn't get into it.`,
        });
        endAll([pid]);
      }
      return false;
    }
    this.lines.set(id, line);
    if (pid !== undefined) this.pids.set(id, pid);
    this.add(thread);
    await thread.begin().catch(() => {});
    return true;
  }
  private thread(id: string, name: string, talk: Talk): Thread {
    const { root, skip } = this.start;
    return new Thread(
      id,
      name,
      talk,
      {
        root,
        points: this.points,
        stopOnErrors: () => this.errors,
        skip: (file) => !isUnder(root, file) || /[\\/]node_modules[\\/]/.test(file) || skip(file),
        around: skip(path.join(root, 'node_modules', 'x', 'x.js')) ? [OURS, ...PACKAGES] : [OURS],
        stopAtStart: () => this.beginning,
        started: () => {
          this.beginning = false;
        },
      },
      this.eventsOf(id),
    );
  }
  private add(thread: Thread) {
    this.threads.set(thread.id, thread);
    this.tellThreads();
  }
  private left(thread: Thread) {
    if (!this.threads.has(thread.id)) return;
    const wasPaused = thread.paused !== null;
    thread.closed();
    this.forget(thread, true);
    this.threads.delete(thread.id);
    this.lines.delete(thread.id);
    this.pids.delete(thread.id);
    if (this.current === thread) this.current = null;
    for (const [point, states] of this.states) {
      if (!states.delete(thread.id) || this.over) continue;
      // It was reached here, so it's a good place. A program that's started again finds it again.
      if (states.size > 0) this.tellPoint(point);
    }
    if (this.over) return;
    if (wasPaused) this.events.running(thread.id);
    this.tellThreads();
    if (!this.program && this.threads.size === 0) {
      void this.output.flush(true).then(() => {
        if (!this.stopped)
          this.events.line({ kind: 'app', text: 'The program ended, or closed its debugger.' });
        this.end(0);
      });
    }
  }
  private end(code: number) {
    if (this.over) return;
    this.over = true;
    for (const line of this.lines.values()) line.close();
    for (const thread of this.threads.values()) thread.closed();
    this.threads.clear();
    void this.meeting?.close();
    this.events.threads([]);
    this.events.ended(this.stopped ? null : code);
  }
  async stop() {
    if (this.over) return;
    this.stopped = true;
    if (!this.program) {
      this.events.line({ kind: 'app', text: 'The debugger left. The program goes on.' });
      for (const line of [...this.lines.values()]) line.close();
      return this.end(0);
    }
    // One that stands still must not go on first: the next line may be what the person wants to prevent.
    if ([...this.threads.values()].some((thread) => thread.paused) && process.platform !== 'win32') {
      const family = await familyOf(this.program.pid);
      endAll([...this.pids.values(), ...family]);
    }
    await this.program.end(0);
    await this.output.flush(true);
    this.end(0);
  }

  // What threads tell

  private eventsOf(id: string): ThreadEvents {
    const { events } = this;
    const thread = () => this.threads.get(id);
    return {
      paused: (pause) => {
        this.current = thread() ?? null;
        // Whatever it printed until here comes first.
        void this.output.flush().then(() => {
          if (!thread()?.paused) return;
          this.tellThreads();
          events.paused({ threadId: id, ...pause });
        });
      },
      resumed: () => {
        const one = thread();
        if (!one) return;
        this.forget(one);
        events.running(id);
        this.tellThreads();
      },
      point: (point, state) => {
        const states = this.states.get(point) ?? new Map<string, PointState>();
        states.set(id, state);
        this.states.set(point, states);
        this.tellPoint(point);
      },
      hit: (point, times) =>
        events.breakpoint(point, { state: 'set', ...(times ? { hits: times } : { hit: true }) }),
      log: (point, text) => events.line({ kind: 'log', text, ...this.placeOf(point) }),
      problem: (point, text) =>
        events.line({
          kind: 'problem',
          text: `The condition of this breakpoint failed. ${text}`,
          ...this.placeOf(point),
        }),
      console: (call) => {
        const one = thread();
        if (one) this.output.called(one, call);
      },
      worker: ({ title, url, talk }) => {
        // Node calls them "[worker 1]", and puts a name behind it when the program gave one.
        const given = title.replace(/^\[?worker( \d+)?\]?\s*/i, '').replace(/^WorkerThread$/, '');
        const name = given || `Worker ${path.posix.basename(url.replaceAll('\\', '/'))}`;
        const worker = this.thread(`t${++this.lastThread}`, name.trim(), talk);
        this.add(worker);
        void worker.begin().catch(() => {});
        return () => this.left(worker);
      },
      finished: () => this.lines.get(id)?.close(),
    };
  }
  private tellThreads() {
    this.events.threads(
      [...this.threads.values()].map(({ id, name, paused }) => ({ id, name, paused: paused !== null })),
    );
  }
  /** One answer for all of them: the best news that any has. Who hasn't loaded the file knows nothing. */
  private tellPoint(point: string) {
    const states = [...(this.states.get(point)?.values() ?? [])];
    const best =
      states.find((s) => s.state === 'set') ?? states.find((s) => s.state === 'never') ?? states[0];
    if (best) this.events.breakpoint(point, best);
  }
  private placeOf(point: string) {
    for (const { file, list } of this.points.values()) {
      const found = list.find((one) => one.id === point);
      if (found) return { file, line: found.line };
    }
    return {};
  }
  private forget(thread: Thread, everything = false) {
    this.shown.delete(thread);
    for (const [id, one] of this.frames) if (one.thread === thread) this.frames.delete(id);
    this.opened.forget(thread, everything);
  }

  // Breakpoints

  setBreakpoints(file: string, list: DriverBreakpoint[]): Promise<void> {
    const work = this.setting.then(async () => {
      const key = fileKey(file);
      const kept = new Set(list.map(({ id }) => id));
      for (const { id } of this.points.get(key)?.list ?? []) if (!kept.has(id)) this.states.delete(id);
      if (list.length > 0) this.points.set(key, { file, list });
      else this.points.delete(key);
      await Promise.all([...this.threads.values()].map((thread) => thread.setPoints(file, list)));
    });
    this.setting = work.catch(() => {});
    return work;
  }
  async linesMoved(file: string, list: DriverBreakpoint[]) {
    if (this.points.has(fileKey(file))) this.points.set(fileKey(file), { file, list });
  }
  async setStopOnErrors(when: StopOnErrors) {
    this.errors = when;
    await Promise.all([...this.threads.values()].map((thread) => thread.setStopOnErrors(when)));
  }

  // Moving

  private paused(threadId?: string): Thread {
    const thread = threadId ? this.threads.get(threadId) : this.current;
    const one = thread?.paused ? thread : [...this.threads.values()].find((t) => t.paused);
    if (!one || (threadId && one.id !== threadId)) {
      throw new AppError('not-paused', 'The program is running, so there is nothing to step through yet.');
    }
    return one;
  }
  /** The one a person most likely means: the last that runs code of the project. */
  private likely(): Thread | undefined {
    if (this.current && this.threads.has(this.current.id)) return this.current;
    const all = [...this.threads.values()];
    return all.findLast((thread) => thread.hasTheirs()) ?? all.at(-1);
  }
  async pause() {
    const all = [...this.threads.values()].filter((thread) => !thread.paused);
    const theirs = all.filter((thread) => thread.hasTheirs());
    const asked = theirs.length > 0 ? theirs : all;
    if (asked.length === 0) {
      throw new AppError(
        'not-ready',
        "There's nothing running that can be paused.",
        'Wait until the program begins.',
      );
    }
    await Promise.all(asked.map((thread) => thread.pause()));
    setTimeout(() => {
      if (this.over || [...this.threads.values()].some((thread) => thread.paused)) return;
      this.events.line({
        kind: 'app',
        text: 'The program is waiting for something to happen. It stops at the next line that runs.',
      });
    }, WAITS).unref();
  }
  async goOn(threadId?: string) {
    await this.paused(threadId).goOn();
  }
  async step(kind: StepKind, threadId?: string) {
    await this.paused(threadId).step(kind);
  }
  async runTo(file: string, line: number) {
    const paused = [...this.threads.values()].find((t) => t.paused) ? this.paused() : null;
    const ready = await Promise.all([...this.threads.values()].map((thread) => thread.stopOnce(file, line)));
    if (!ready.some(Boolean)) {
      throw new AppError(
        'not-reached',
        "The program hasn't loaded that line, so it can't run to it.",
        'Set a breakpoint there instead.',
      );
    }
    await paused?.goOn();
  }

  // Looking

  async stack(threadId?: string): Promise<DriverFrame[]> {
    const thread = this.paused(threadId);
    const of = thread.paused as object;
    const known = this.shown.get(thread);
    if (known?.of === of) return known.list;
    const frames = await thread.frames();
    if (thread.paused !== of) return this.stack(threadId);
    const list = frames.map((frame, i): DriverFrame => {
      const id = `f${++this.lastFrame}`;
      this.frames.set(id, { thread, frame, top: i === 0 });
      const system = frame.url.startsWith('node:') || new RegExp(OURS).test(frame.url);
      return {
        id,
        name: frame.name,
        file: frame.spot?.file ?? (frame.url || null),
        line: frame.spot?.line ?? frame.line,
        column: frame.spot?.column ?? frame.column,
        ...(system ? { system } : {}),
        ...(frame.isAsync ? { earlier: true } : {}),
      };
    });
    this.shown.set(thread, { of, list });
    return list;
  }
  private frame(id: string) {
    const found = this.frames.get(id);
    if (!found) throw new AppError('frame-gone', 'The program went on since then, so its values are gone.');
    return found;
  }
  async scopes(frameId: string): Promise<DriverScope[]> {
    const { thread, frame, top } = this.frame(frameId);
    return this.opened.scopes(thread, frame, top, thread.paused?.group ?? LASTING);
  }
  inside(ref: string, from: number, count: number) {
    return this.opened.inside(ref, from, count);
  }
  setValue(ref: string, name: string, value: string): Promise<DebugValue> {
    const frame = this.current?.paused?.frames[0]?.callFrameId;
    return this.opened.set(ref, name, value, frame).catch((error) => {
      throw error instanceof Thrown
        ? new AppError('not-set', `${name} couldn't be changed.`, error.message)
        : error;
    });
  }
  async evaluate(text: string, options: { frameId?: string; look?: boolean }): Promise<DebugValue> {
    const chosen = options.frameId ? this.frame(options.frameId) : null;
    const thread = chosen?.thread ?? this.likely();
    if (!thread) throw new AppError('not-ready', "The program hasn't begun yet, so it can't answer.");
    const frame = (chosen?.frame.callFrame ?? thread.paused?.frames[0])?.callFrameId;
    const group = (options.look && thread.paused?.group) || LASTING;
    try {
      const value = await thread.evaluate(text, { ...(frame ? { frame } : {}), look: options.look, group });
      return this.opened.value(thread, text, value, group);
    } catch (error) {
      if (!(error instanceof Thrown)) throw error;
      if (options.look && error.refused) {
        throw new AppError(
          'may-change',
          'Looking at this could change something in the program, so it was left alone.',
        );
      }
      throw new AppError('threw', error.message);
    }
  }
  async type(text: string) {
    if (!this.program)
      throw new AppError('no-input', 'A program that was already running reads from where it was started.');
    await this.program.write(text.endsWith('\n') ? text : `${text}\n`);
  }
}

const isUnder = (root: string, file: string) => {
  const inside = path.relative(fileKey(root), fileKey(file));
  return inside !== '' && !inside.startsWith('..') && !path.isAbsolute(inside);
};
/** What a person calls a program: the file they wrote, or the tool from a package. */
/** The file in an address like `file:///C:/kettle/tick.js`. The title has `_` for some signs on Windows. */
export function scriptOf(url: string): string {
  const place = /^file:\/\/\/?([A-Za-z]:.*)$/.exec(url)?.[1] ?? /^file:\/\/(\/.*)$/.exec(url)?.[1] ?? '';
  try {
    return decodeURIComponent(place);
  } catch {
    return place;
  }
}
/** On Windows, Node writes `_` for every `\` there. Inside the project, the start of it can be put right. */
export function realPlace(script: string, root: string): string {
  if (!/^[A-Za-z]:_/.test(script)) return script;
  const start = `${root.replace(/[\\/]+$/, '').replace(/[\\/]/g, '_')}_`;
  if (!script.toLowerCase().startsWith(start.toLowerCase())) return script;
  return `${root.replace(/[\\/]+$/, '')}/${script.slice(start.length)}`;
}
function nameOf(script: string, root: string): string {
  const tool = /\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(
    script.slice(script.lastIndexOf('/node_modules/')),
  )?.[1];
  if (tool) return tool;
  if (!script) return 'node';
  return isUnder(root, script)
    ? path.relative(root, script).replaceAll('\\', '/')
    : path.posix.basename(script);
}
