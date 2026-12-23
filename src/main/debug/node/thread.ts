/**
 * One line of work in a program: a process or a worker. Each has its own debugger, with its own scripts,
 * breakpoints and values. This one knows about lines and files. What V8 calls them stays in here.
 */
import type { StepKind, StopOnErrors } from '../../../shared';
import type { DriverBreakpoint, DriverPause } from '../driver';
import { codeIn, conditionOf, readTold, TELL } from './conditions';
import { addressPattern, fileKey, fileOf, readMap, type ScriptMap, type Spot } from './maps';
import type { Protocol } from './protocol';
import { Talk } from './talk';
import { isNodeLoader, LAST_WORDS, LISTEN, leavesFile, placesOf, type Step } from './uncaught';
import { asArgument, messageOf, problemOf } from './values';

type Remote = Protocol.RemoteObject;

interface Script {
  id: string;
  url: string;
  file: string | null;
  /** The address of its map, when it has one. */
  address?: string;
  map?: Promise<ScriptMap | null>;
}
/** A breakpoint as V8 has it: by address for files that run as they are, by place for the rest. */
interface Placed {
  id: string;
  point: DriverBreakpoint;
  file: string;
  /** Where it was put, for one that came in while its script was about to run. */
  at?: Protocol.Location;
}
export interface Frame {
  /** V8's own, for asking. Missing for what came before an `await`. */
  callFrame?: Protocol.CallFrame;
  name: string;
  spot: Spot | null;
  /** Where V8 says it is, for code that has no file. */
  url: string;
  line: number;
  column: number;
  isAsync: boolean;
}
export interface PointState {
  state: 'set' | 'never' | 'waiting';
  why?: string;
  line?: number;
}
export interface ThreadEvents {
  paused(pause: Omit<DriverPause, 'threadId'>): void;
  resumed(): void;
  point(id: string, state: PointState): void;
  hit(id: string, times?: number): void;
  log(id: string, text: string): void;
  problem(id: string, text: string): void;
  console(call: Protocol.Events['Runtime.consoleAPICalled']): void;
  /** Its worker threads, when it's a process. */
  worker(info: { title: string; url: string; talk: Talk; waiting: boolean }): () => void;
  /** The program is over and only waits for the debugger to leave. */
  finished(): void;
}
export interface ThreadOptions {
  root: string;
  /** Every breakpoint that's on, by file. Shared by all threads and kept up to date by the session. */
  points: Map<string, { file: string; list: DriverBreakpoint[] }>;
  stopOnErrors: () => StopOnErrors;
  skip(file: string): boolean;
  /** Steps don't go into these. */
  around: string[];
  /** Stop at the first line of the first file of the project. */
  stopAtStart(): boolean;
  started(): void;
}

/**
 * Every script but those of packages and of Node itself. Tools keep the project's own code in folders
 * like `node_modules/.vite`, and pnpm keeps packages in `node_modules/.pnpm`.
 */
const NOT_PACKAGES = '[\\\\/]node_modules[\\\\/](?!\\.(?!pnpm|bun|store))';
const GATE = `^(?!node:)(?!.*${NOT_PACKAGES}).+`;
/** A program that's busy outside of JavaScript can't answer. Nobody waits longer for it than this, and less the next time. */
const ANSWERS = 400;
/** So many caught errors are looked at for one that isn't. A program that throws all the time stays quick. */
const MOST_ERRORS = 200;
/** How far below its line a breakpoint may move. */
const REACH = 60;

export class Thread {
  paused: {
    frames: Protocol.CallFrame[];
    came?: Protocol.StackTrace;
    /** The way there, told by the error itself, when the program has left all of it. */
    past?: Protocol.StackTrace['callFrames'];
    group: string;
    /** Something was changed since it stopped, so what V8 noted down about the variables may be old. */
    touched?: boolean;
  } | null = null;
  over = false;
  private scripts = new Map<string, Script>();
  private placed = new Map<string, Placed>();
  /** Files whose breakpoints were asked for by address. */
  private byAddress = new Map<string, string[]>();
  /** Files that turned out to run through a map, so an address with the same line would be wrong. */
  private mapped = new Set<string>();
  private once: string[] = [];
  private asked: 'pause' | 'step' | 'start' | 'run' | null = null;
  private stepKind: StepKind = 'over';
  private tries = 0;
  private turn = 0;
  private starting: string | null = null;
  /**
   * V8 stops before a script with a map runs, but not for files that `require` loads. Those have a stop at
   * the first thing they do instead, so their breakpoints are in place before anything else happens.
   */
  private gate: string | null = null;
  private gateTimer: NodeJS.Timeout | undefined;
  private passed = new Map<string, number>();
  private workers = new Map<string, { talk: Talk; gone: () => void }>();
  private states = new Map<string, PointState>();

  constructor(
    readonly id: string,
    public name: string,
    readonly talk: Talk,
    private options: ThreadOptions,
    private events: ThreadEvents,
  ) {}

  /** Puts everything in place, then lets the program begin. */
  async begin(): Promise<void> {
    const { talk } = this;
    talk.on('Debugger.scriptParsed', (script) => this.parsed(script));
    talk.on('Debugger.breakpointResolved', (event) => this.resolved(event));
    talk.on('Debugger.paused', (event) => {
      this.stopped(event).catch(() => void talk.tell('Debugger.resume', {}));
    });
    talk.on('Debugger.resumed', () => this.goes());
    talk.on('Runtime.bindingCalled', ({ name, payload }) => {
      const told = name === TELL ? readTold(payload) : null;
      if (!told) return;
      if (told.kind === 'count') this.events.hit(told.id, Number(told.text));
      else if (told.kind === 'log') this.events.log(told.id, told.text);
      else this.events.problem(told.id, told.text);
    });
    talk.on('Runtime.consoleAPICalled', (call) => this.events.console(call));
    talk.on('NodeRuntime.waitingForDisconnect', () => this.events.finished());
    talk.on('NodeWorker.attachedToWorker', (event) => {
      const { sessionId, workerInfo, waitingForDebugger } = event;
      const worker = new Talk(
        (message) => void talk.tell('NodeWorker.sendMessageToWorker', { sessionId, message }),
      );
      const { title, url } = workerInfo;
      const gone = this.events.worker({ title, url, talk: worker, waiting: waitingForDebugger });
      this.workers.set(sessionId, { talk: worker, gone });
    });
    talk.on('NodeWorker.receivedMessageFromWorker', ({ sessionId, message }) =>
      this.workers.get(sessionId)?.talk.heard(message),
    );
    talk.on('NodeWorker.detachedFromWorker', ({ sessionId }) => {
      const worker = this.workers.get(sessionId);
      this.workers.delete(sessionId);
      worker?.talk.closed();
      worker?.gone();
    });

    // All of it in one go: they're worked through in order, and waiting for each would take longer.
    await Promise.all([
      talk.tell('Runtime.enable'),
      talk.tell('Runtime.addBinding', { name: TELL }),
      talk.tell('Debugger.enable'),
      talk.tell('Debugger.setAsyncCallStackDepth', { maxDepth: 24 }),
      talk.tell('Debugger.setBlackboxPatterns', { patterns: this.options.around }),
      this.setStopOnErrors(this.options.stopOnErrors()),
      talk.tell('Debugger.setInstrumentationBreakpoint', {
        instrumentation: 'beforeScriptWithSourceMapExecution',
      }),
      talk.tell('Runtime.evaluate', { expression: LISTEN, silent: true }),
      this.options.stopAtStart() ? this.watchStart() : null,
      this.openGate(),
      talk.tell('NodeRuntime.notifyWhenWaitingForDisconnect', { enabled: true }),
      talk.tell('NodeWorker.enable', { waitForDebuggerOnStart: true }),
      ...[...this.options.points.values()].map(({ file, list }) => this.setPoints(file, list)),
    ]);
    await this.letGo();
  }
  /**
   * A program says where it can be reached, and only then begins to wait. On a slow disk our word to go on
   * comes in between, and it would wait forever for the next one. To a program that runs it means nothing.
   */
  private async letGo(again = [50, 150, 400, 1000, 2500, 5000]) {
    await this.talk.tell('Runtime.runIfWaitingForDebugger');
    const [wait, ...rest] = again;
    if (wait === undefined || this.over) return;
    this.reminder = setTimeout(() => void this.letGo(rest), wait);
    this.reminder.unref();
  }
  private reminder?: NodeJS.Timeout;
  closed() {
    if (this.over) return;
    this.over = true;
    clearTimeout(this.reminder);
    this.paused = null;
    clearTimeout(this.gateTimer);
    this.talk.closed();
    for (const worker of this.workers.values()) {
      worker.talk.closed();
      worker.gone();
    }
    this.workers.clear();
  }

  private silent = false;
  /** What it tells comes in order, so once it answers, everything it told before has been heard. */
  async heardAll(): Promise<void> {
    if (this.over) return;
    const answer = this.talk.tell('Runtime.getIsolateId').then(() => {
      this.silent = false;
    });
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(
        () => {
          this.silent = true;
          // If it was us who were busy, the answer lies here already and is read before this is over.
          setImmediate(() => setImmediate(resolve));
        },
        this.silent ? ANSWERS / 5 : ANSWERS,
      );
    });
    await Promise.race([answer, late]);
    clearTimeout(timer);
  }

  // Scripts and their maps

  private parsed(event: Protocol.ScriptParsed) {
    if (event.url === '' && !event.sourceMapURL) return;
    const file = fileOf(event.url);
    const script: Script = { id: event.scriptId, url: event.url, file };
    if (event.url.startsWith('node:')) return void this.scripts.set(script.id, script);
    if (event.sourceMapURL) script.address = event.sourceMapURL;
    this.scripts.set(script.id, script);
    if (file && !script.address) this.checkPlain(file);
    // One that was already there when we came has no moment before it runs.
    else if (this.isRead(script)) void this.mapOf(script).then((map) => map && this.place(script, map));
  }
  /** Maps of packages aren't worth reading: there are hundreds. Tools keep the project's own in `.vite` and the like. */
  private isRead(script: Script) {
    if (!script.address) return false;
    return !script.file || !new RegExp(NOT_PACKAGES).test(script.file);
  }
  private mapOf(script: Script): Promise<ScriptMap | null> {
    if (!script.address || !this.isRead(script)) return Promise.resolve(null);
    script.map ??= readMap(script.address, script.file, this.options.root);
    return script.map;
  }
  /** A file that runs as it was written. V8 answers right away where its breakpoints went. */
  private checkPlain(file: string) {
    const entry = this.options.points.get(fileKey(file));
    if (!entry) return;
    setTimeout(() => {
      if (this.over) return;
      for (const { id } of entry.list) {
        if (this.states.get(id)?.state === 'waiting') this.say(id, NOWHERE);
      }
    }, 300);
  }
  private say(id: string, state: PointState) {
    this.states.set(id, state);
    this.events.point(id, state);
  }

  /** The place in the project, for a place in the running code. */
  async spot(at: Protocol.Location): Promise<{ spot: Spot | null; script?: Script; unmapped: boolean }> {
    const script = this.scripts.get(at.scriptId);
    if (!script) return { spot: null, unmapped: false };
    const column = at.columnNumber ?? 0;
    const map = await this.mapOf(script);
    if (map) {
      const spot = map.original({ line: at.lineNumber, column });
      if (spot) return { spot, script, unmapped: false };
    }
    if (!script.file) return { spot: null, script, unmapped: map !== null };
    return { spot: { file: script.file, line: at.lineNumber + 1, column }, script, unmapped: map !== null };
  }

  // Breakpoints

  private async openGate() {
    clearTimeout(this.gateTimer);
    if (this.gate !== null || this.over) return;
    if (this.options.points.size === 0 && !this.options.stopAtStart()) return;
    this.gate = '';
    const answer = await this.talk.tell('Debugger.setBreakpointByUrl', {
      urlRegex: GATE,
      lineNumber: 0,
      // Only what `require` loads has this name. The rest is stopped by V8 itself.
      condition: "typeof __filename === 'string'",
    });
    this.gate = answer?.breakpointId ?? null;
  }
  private async closeGate() {
    const breakpointId = this.gate;
    if (!breakpointId) return;
    this.gate = null;
    await this.talk.tell('Debugger.removeBreakpoint', { breakpointId });
  }

  /** Replaces the breakpoints of one file. */
  async setPoints(file: string, list: DriverBreakpoint[]): Promise<void> {
    const key = fileKey(file);
    if (list.length > 0) void this.openGate();
    const old = [...this.placed].filter(([, placed]) => fileKey(placed.file) === key).map(([id]) => id);
    old.push(...(this.byAddress.get(key) ?? []));
    this.byAddress.delete(key);
    for (const id of old) this.placed.delete(id);
    const removed = [...new Set(old)].map((breakpointId) =>
      this.talk.tell('Debugger.removeBreakpoint', { breakpointId }),
    );
    for (const point of list) this.states.set(point.id, { state: 'waiting' });
    const good = await this.readable(list);
    await Promise.all(removed);
    const loaded = [...this.scripts.values()].filter((script) => this.isRead(script));
    let throughMap = false;
    for (const script of loaded) {
      const map = await this.mapOf(script);
      if (!map?.has(file)) continue;
      throughMap = true;
      const going = this.placeIn(script, map, file, good);
      this.placing.set(`${script.id} ${key}`, going);
      await going;
    }
    if (throughMap || this.mapped.has(key)) {
      this.mapped.add(key);
      return;
    }
    const pattern = addressPattern(file);
    await Promise.all(
      good.map(async (point) => {
        const condition = conditionOf(point);
        const answer = await this.talk.tell('Debugger.setBreakpointByUrl', {
          urlRegex: pattern,
          lineNumber: point.line - 1,
          ...(condition ? { condition } : {}),
        });
        if (!answer) return;
        this.byAddress.set(key, [...(this.byAddress.get(key) ?? []), answer.breakpointId]);
        this.placed.set(answer.breakpointId, { id: answer.breakpointId, point, file });
        const at = answer.locations.find((l) => !this.scripts.get(l.scriptId)?.address);
        const isLoaded = [...this.scripts.values()].some(
          (s) => s.file && !s.address && fileKey(s.file) === key,
        );
        if (at) this.say(point.id, { state: 'set', line: at.lineNumber + 1 });
        else if (isLoaded) this.say(point.id, NOWHERE);
        else this.say(point.id, { state: 'waiting' });
      }),
    );
  }
  /** Leaves out the ones whose condition can't be read, and says why. */
  private async readable(list: DriverBreakpoint[]): Promise<DriverBreakpoint[]> {
    const checked = await Promise.all(
      list.map(async (point) => {
        for (const code of codeIn(point)) {
          const problem = await this.unreadable(code);
          if (!problem) continue;
          this.say(point.id, { state: 'never', why: `"${code}" can't be worked out. ${problem}` });
          return null;
        }
        return point;
      }),
    );
    return checked.filter((point) => point !== null);
  }
  private async unreadable(code: string): Promise<string | null> {
    const answer = await this.talk.tell('Runtime.compileScript', {
      expression: `()=>(${code}\n)`,
      sourceURL: '',
      persistScript: false,
    });
    return answer?.exceptionDetails ? problemOf(answer.exceptionDetails) : null;
  }

  /** A script that comes from other files is about to run: its breakpoints go in now. */
  private async place(script: Script, map: ScriptMap) {
    for (const { file, list } of [...this.options.points.values()]) {
      if (!map.has(file)) continue;
      const key = fileKey(file);
      this.mapped.add(key);
      const wrong = this.byAddress.get(key) ?? [];
      this.byAddress.delete(key);
      for (const id of wrong) this.placed.delete(id);
      await Promise.all(
        wrong.map((breakpointId) => this.talk.tell('Debugger.removeBreakpoint', { breakpointId })),
      );
      // Hearing about the script and stopping before it both lead here. Whoever is second waits.
      const here = `${script.id} ${key}`;
      const going =
        this.placing.get(here) ?? this.readable(list).then((l) => this.placeIn(script, map, file, l));
      this.placing.set(here, going);
      await going;
    }
  }
  private placing = new Map<string, Promise<void>>();
  private async placeIn(script: Script, map: ScriptMap, file: string, list: DriverBreakpoint[]) {
    await Promise.all(
      list.map(async (point) => {
        const found = await this.find(script, map, file, point.line);
        if (!found) {
          if (this.states.get(point.id)?.state !== 'set') this.say(point.id, NOWHERE);
          return;
        }
        const condition = conditionOf(point);
        for (const location of found.locations) {
          const answer = await this.talk.tell('Debugger.setBreakpoint', {
            location,
            ...(condition ? { condition } : {}),
          });
          if (!answer) continue;
          this.placed.set(answer.breakpointId, {
            id: answer.breakpointId,
            point,
            file,
            at: answer.actualLocation,
          });
          this.say(point.id, { state: 'set', line: found.line });
        }
      }),
    );
  }
  /** The nearest line from here on where the running code can stop, and where that is. */
  private async find(script: Script, map: ScriptMap, file: string, line: number) {
    for (const next of map.after(file, line, REACH)) {
      const locations: Protocol.Location[] = [];
      let first: number | null = null;
      for (const place of map.running(file, next).slice(0, 8)) {
        const answer = await this.talk.tell('Debugger.getPossibleBreakpoints', {
          start: { scriptId: script.id, lineNumber: place.line, columnNumber: place.column },
          end: { scriptId: script.id, lineNumber: place.line + 1, columnNumber: 0 },
        });
        const stop = answer?.locations
          .map((at) => ({ at, spot: map.original({ line: at.lineNumber, column: at.columnNumber ?? 0 }) }))
          .find(({ spot }) => spot && spot.line === next && fileKey(spot.file) === fileKey(file));
        if (!stop?.spot) continue;
        // The rest of a statement that was spread over several lines isn't another place to stop.
        first ??= stop.spot.column;
        if (stop.spot.column === first) locations.push(stop.at);
      }
      if (locations.length > 0) return { line: next, locations };
    }
    return null;
  }
  private resolved({ breakpointId, location }: Protocol.Events['Debugger.breakpointResolved']) {
    const placed = this.placed.get(breakpointId);
    if (!placed || this.scripts.get(location.scriptId)?.address) return;
    this.say(placed.point.id, { state: 'set', line: location.lineNumber + 1 });
  }

  // Stopping

  async setStopOnErrors(when: StopOnErrors, plainly = false) {
    // What V8 calls caught is looked at again. See `uncaught.ts`.
    const state = when === 'never' ? 'none' : when === 'all' || !plainly ? 'all' : 'uncaught';
    if (state === this.stopsAt) return;
    this.stopsAt = state;
    await this.talk.tell('Debugger.setPauseOnExceptions', { state });
  }
  private stopsAt: 'none' | 'uncaught' | 'all' = 'none';
  private caught = 0;
  /** What was shown already, so the program's last words don't say it again. */
  private lastError: string | null = null;
  private async isCaught(event: Protocol.Paused): Promise<boolean> {
    if (this.caught++ > MOST_ERRORS) void this.setStopOnErrors(this.options.stopOnErrors(), true);
    const frames: Array<Protocol.Location & { url?: string }> = event.callFrames.map((f) => f.location);
    for (let came = event.asyncStackTrace; came; came = came.parent) frames.push(...came.callFrames);
    const end = frames.findIndex(({ scriptId }) => isNodeLoader(this.scripts.get(scriptId)?.url));
    if (end === -1) return true;
    const way = await Promise.all(
      frames.slice(0, end).map(async ({ scriptId, lineNumber, columnNumber }): Promise<Step> => {
        const isNodes = this.scripts.get(scriptId)?.url.startsWith('node:');
        const answer = isNodes ? null : await this.talk.tell('Debugger.getScriptSource', { scriptId });
        return { source: answer?.scriptSource ?? null, line: lineNumber, column: columnNumber ?? 0 };
      }),
    );
    return !(await leavesFile(way).catch(() => false));
  }
  /** The program is about to end, and what threw is gone from the stack. The error still knows where it was. */
  private async lastWords(event: Protocol.Paused): Promise<boolean> {
    const [frame] = event.callFrames;
    if (this.options.stopOnErrors() === 'never' || !frame) return false;
    const answer = await this.talk.tell('Debugger.evaluateOnCallFrame', {
      callFrameId: frame.callFrameId,
      expression: 'thrown',
      silent: true,
    });
    const thrown = answer?.result;
    if (!thrown || thrown.description === this.lastError) return false;
    const byAddress = new Map([...this.scripts.values()].map((script) => [script.url, script.id]));
    const past = placesOf(thrown.description ?? '').flatMap(({ name, url, line, column }) => {
      const scriptId = byAddress.get(url);
      return scriptId
        ? [{ functionName: name, scriptId, url, lineNumber: line - 1, columnNumber: column }]
        : [];
    });
    const theirs = past.some(({ scriptId }) => {
      const file = this.scripts.get(scriptId)?.file;
      return file && !this.options.skip(file);
    });
    // An error without any place in the project, like a package that isn't there, is in the output.
    if (!theirs) return false;
    this.asked = null;
    this.forgetOnce();
    this.thrown = thrown;
    this.paused = { frames: [], past, group: `pause-${++this.turn}` };
    this.events.paused({ why: 'exception', text: textOf(thrown) });
    return true;
  }
  private async watchStart() {
    const answer = await this.talk.tell('Debugger.setInstrumentationBreakpoint', {
      instrumentation: 'beforeScriptExecution',
    });
    this.starting = answer?.breakpointId ?? null;
  }
  /** The first thing a file does. Null for one that only has functions for others. */
  private async firstIn(script: Script, map: ScriptMap | null): Promise<Protocol.Location | null> {
    const from = async (line: number, column: number) => {
      const answer = await this.talk.tell('Debugger.getPossibleBreakpoints', {
        start: { scriptId: script.id, lineNumber: line, columnNumber: column },
        restrictToFunction: true,
      });
      return answer?.locations.find(
        (at) =>
          at.type !== 'return' &&
          (!map || map.original({ line: at.lineNumber, column: at.columnNumber ?? 0 })),
      );
    };
    const found = await from(0, 0);
    if (found || !map) return found ?? null;
    // Tools put a function around it. The code that was written begins further in.
    const first = map.first();
    return (first && (await from(first.line, first.column))) ?? null;
  }
  /** At the first thing a file does. Gives the breakpoints that are right here, because they came in too late. */
  private async atGate(top: Protocol.CallFrame): Promise<string[]> {
    const script = this.scripts.get(top.location.scriptId);
    if (!script) return [];
    const map = await this.mapOf(script);
    if (map) await this.place(script, map);
    const times = (this.passed.get(script.id) ?? 0) + 1;
    this.passed.set(script.id, times);
    // The first thing is inside a loop. Everything is in place by now, so it's better to stay out of the way.
    if (times > 20) await this.closeGate();
    const here = (at?: Protocol.Location) =>
      at?.scriptId === top.location.scriptId &&
      at.lineNumber === top.location.lineNumber &&
      (at.columnNumber ?? 0) === (top.location.columnNumber ?? 0);
    const found: string[] = [];
    for (const { id, point, at } of map && times === 1 ? [...this.placed.values()] : []) {
      if (!here(at)) continue;
      const condition = conditionOf(point);
      const answer = condition
        ? await this.talk.tell('Debugger.evaluateOnCallFrame', {
            callFrameId: top.callFrameId,
            expression: condition,
            silent: true,
          })
        : null;
      if (!condition || answer?.result.value === true) found.push(id);
    }
    if (this.starting && this.options.stopAtStart() && this.isTheirs(script, map)) {
      const location = await this.firstIn(script, map);
      if (location) {
        const id = await this.beginAt(location, here(location));
        if (id) found.push(id);
      }
    }
    return found;
  }
  /** The place to stop at first is known. Gives its name when the program stands there already. */
  private async beginAt(location: Protocol.Location, isHere: boolean): Promise<string | null> {
    const answer = await this.talk.tell('Debugger.setBreakpoint', { location });
    const breakpointId = this.starting;
    if (!answer || !breakpointId) return null;
    this.starting = null;
    this.options.started();
    this.once.push(answer.breakpointId);
    this.asked = 'start';
    await this.talk.tell('Debugger.removeBreakpoint', { breakpointId });
    return isHere ? answer.breakpointId : null;
  }
  private async stopped(event: Protocol.Paused) {
    const reasons =
      event.reason === 'ambiguous'
        ? ((event.data?.reasons as Array<{ reason: string; auxData?: Record<string, unknown> }>) ?? [])
        : [{ reason: event.reason, auxData: event.data }];
    const before = reasons.find((one) => one.reason === 'instrumentation');
    if (before) {
      const id = String(before.auxData?.scriptId ?? event.callFrames[0]?.location.scriptId ?? '');
      const script = this.scripts.get(id);
      const map = script ? await this.mapOf(script) : null;
      if (script && map) await this.place(script, map);
      if (script && this.starting && this.options.stopAtStart() && this.isTheirs(script, map)) {
        const location = await this.firstIn(script, map);
        if (location) await this.beginAt(location, false);
      }
      await this.talk.tell('Debugger.resume', {});
      return;
    }

    const top = event.callFrames[0];
    if (top && this.scripts.get(top.location.scriptId)?.url === LAST_WORDS) {
      if (!(await this.lastWords(event))) await this.talk.tell('Debugger.resume', {});
      return;
    }
    const isError = (reason: string) => reason === 'exception' || reason === 'promiseRejection';
    const doubted = reasons.findIndex(({ reason, auxData }) => isError(reason) && auxData?.uncaught !== true);
    if (doubted !== -1 && this.options.stopOnErrors() !== 'all' && (await this.isCaught(event))) {
      reasons.splice(doubted, 1);
      if (reasons.length === 0 && !event.hitBreakpoints?.length && !this.asked) {
        await this.talk.tell('Debugger.resume', {});
        return;
      }
    }
    let given = event.hitBreakpoints ?? [];
    if (top && this.gate && given.includes(this.gate)) {
      const { gate } = this;
      given = [...given.filter((id) => id !== gate), ...(await this.atGate(top))];
      const plain = reasons.every((one) => one.reason === 'other');
      if (given.length === 0 && plain && this.asked !== 'pause') {
        await this.talk.tell('Debugger.resume', {});
        return;
      }
    }
    void this.openGate();
    const where = top ? await this.spot(top.location) : null;
    const hits = given.filter((id) => !this.once.includes(id));
    const points = hits.map((id) => this.placed.get(id)).filter((placed) => placed !== undefined);
    const ran = given.some((id) => this.once.includes(id));
    const error = reasons.find((one) => isError(one.reason));
    // One that was meant for the file a person wrote, and hit the code made from it.
    if (hits.length > 0 && points.length === 0 && !error && !ran && !this.asked) {
      await this.talk.tell('Debugger.resume', {});
      return;
    }
    if (
      this.asked &&
      this.asked !== 'pause' &&
      this.asked !== 'run' &&
      points.length === 0 &&
      !error &&
      !ran
    ) {
      const lost = where?.unmapped && fileKey(where.spot?.file ?? '') === fileKey(where.script?.file ?? '');
      const url = where?.script?.url ?? '';
      // Back in what called the code of the project. From there it goes on to wherever that comes again.
      const around = this.options.around.some((pattern) => new RegExp(pattern).test(url));
      if ((lost || around || url === '') && this.tries++ < 40) {
        await this.move(around ? 'out' : this.stepKind);
        return;
      }
    }
    const why: DriverPause['why'] = error
      ? 'exception'
      : points.length > 0
        ? 'breakpoint'
        : this.asked === 'pause'
          ? 'pause'
          : this.asked === 'start'
            ? 'start'
            : this.asked || ran
              ? 'step'
              : reasons.some((one) => /^break on start$/i.test(one.reason))
                ? 'start'
                : 'statement';
    this.asked = null;
    this.forgetOnce();
    this.paused = {
      frames: event.callFrames,
      ...(event.asyncStackTrace ? { came: event.asyncStackTrace } : {}),
      group: `pause-${++this.turn}`,
    };
    const thrown = error?.auxData as (Remote & { uncaught?: boolean }) | undefined;
    this.thrown = thrown ?? null;
    if (thrown) this.lastError = thrown.description ?? null;
    void this.setStopOnErrors(this.options.stopOnErrors(), this.caught > MOST_ERRORS);
    for (const { point } of points) if ((point.after ?? 1) <= 1) this.events.hit(point.id);
    this.events.paused({
      why,
      ...(points[0] ? { breakpointId: points[0].point.id } : {}),
      ...(thrown ? { text: textOf(thrown) } : {}),
    });
  }
  /** What was thrown, while it's stopped at that. */
  thrown: Remote | null = null;
  /** Runs code of the project, as far as that's known by now. */
  hasTheirs(): boolean {
    return [...this.scripts.values()].some((script) => script.file && !this.options.skip(script.file));
  }
  private isTheirs(script: Script, map: ScriptMap | null) {
    const files = map ? map.files : [script.file];
    return files.some((file) => file !== null && !this.options.skip(file));
  }

  // Moving

  async pause() {
    this.asked = 'pause';
    await this.talk.ask('Debugger.pause');
  }
  /** It moves again. Known the moment it's asked to, so nobody takes the old place for the new one. */
  private goes() {
    if (!this.paused) return;
    const { group } = this.paused;
    this.paused = null;
    void this.talk.tell('Runtime.releaseObjectGroup', { objectGroup: group });
    this.events.resumed();
  }
  async goOn() {
    this.asked = null;
    const going = this.talk.tell('Debugger.resume', {});
    this.goes();
    await going;
  }
  async step(kind: StepKind) {
    this.asked = 'step';
    this.stepKind = kind;
    this.tries = 0;
    // Going on after an error that's caught would end the step too.
    void this.setStopOnErrors(this.options.stopOnErrors(), true);
    // Files that load during the step would stop it. This is over in a moment, or the program runs on.
    void this.closeGate();
    this.gateTimer = setTimeout(() => void this.openGate(), 300);
    const going = this.move(kind);
    this.goes();
    await going;
  }
  private async move(kind: StepKind) {
    if (kind === 'over') await this.talk.tell('Debugger.stepOver');
    else if (kind === 'out') await this.talk.tell('Debugger.stepOut');
    else await this.talk.tell('Debugger.stepInto', {});
  }
  /** Puts a stop at this line that's gone at the next stop, wherever that is. */
  async stopOnce(file: string, line: number): Promise<boolean> {
    this.forgetOnce();
    const key = fileKey(file);
    for (const script of this.scripts.values()) {
      const map = await this.mapOf(script);
      if (map ? !map.has(file) : !script.file || fileKey(script.file) !== key) continue;
      const locations = map
        ? ((await this.find(script, map, file, line))?.locations ?? [])
        : ((
            await this.talk.tell('Debugger.getPossibleBreakpoints', {
              start: { scriptId: script.id, lineNumber: line - 1, columnNumber: 0 },
              end: { scriptId: script.id, lineNumber: line - 1 + REACH, columnNumber: 0 },
            })
          )?.locations.slice(0, 1) ?? []);
      for (const location of locations) {
        const answer = await this.talk.tell('Debugger.setBreakpoint', { location });
        if (answer) this.once.push(answer.breakpointId);
        // There's one of the person's own at that very place, which does just as well.
        else if ([...this.placed.values()].some((p) => fileKey(p.file) === key)) return true;
      }
    }
    return this.once.length > 0;
  }
  private forgetOnce() {
    for (const breakpointId of this.once) void this.talk.tell('Debugger.removeBreakpoint', { breakpointId });
    this.once = [];
  }

  // Looking

  async frames(): Promise<Frame[]> {
    const paused = this.paused;
    if (!paused) return [];
    const frames: Frame[] = await Promise.all(
      paused.frames.map(async (callFrame) => {
        const { spot, script } = await this.spot(callFrame.location);
        const at = callFrame.location;
        return {
          callFrame,
          name: callFrame.functionName || (isTop(callFrame) ? '(top level)' : '(anonymous)'),
          spot,
          // Newer versions leave the frame's own address empty.
          url: script?.url ?? callFrame.url,
          line: at.lineNumber + 1,
          column: at.columnNumber ?? 0,
          isAsync: false,
        };
      }),
    );
    const add = async (one: Protocol.StackTrace['callFrames'][number], isAsync: boolean) => {
      const { spot } = await this.spot(one);
      frames.push({
        name: one.functionName || (isAsync ? '(anonymous)' : '(top level)'),
        spot,
        url: one.url,
        line: one.lineNumber + 1,
        column: one.columnNumber,
        isAsync,
      });
    };
    for (const one of paused.past ?? []) await add(one, false);
    for (let came = paused.came; came; came = came.parent) {
      for (const one of came.callFrames) await add(one, true);
    }
    return frames;
  }
  async evaluate(text: string, options: { frame?: string; look?: boolean; group: string }): Promise<Remote> {
    const code = /^\s*\{/.test(text) && !(await this.unreadable(text)) ? `(${text}\n)` : text;
    if (!options.look && this.paused) this.paused.touched = true;
    const rest = {
      objectGroup: options.group,
      generatePreview: true,
      silent: true,
      ...(options.look ? { throwOnSideEffect: true, timeout: 500 } : { includeCommandLineAPI: true }),
    };
    const answer = options.frame
      ? await this.talk.ask('Debugger.evaluateOnCallFrame', {
          callFrameId: options.frame,
          expression: code,
          ...rest,
        })
      : await this.talk.ask('Runtime.evaluate', {
          expression: code,
          ...(options.look ? {} : { replMode: true }),
          ...rest,
        });
    if (answer.exceptionDetails)
      throw new Thrown(problemOf(answer.exceptionDetails), answer.exceptionDetails);
    return answer.result;
  }
  async setVariable(frame: string, scope: number, name: string, value: Remote) {
    if (this.paused) this.paused.touched = true;
    await this.talk.ask('Debugger.setVariableValue', {
      callFrameId: frame,
      scopeNumber: scope,
      variableName: name,
      newValue: asArgument(value),
    });
  }
}

/** Something the program threw while it was asked. */
export class Thrown extends Error {
  readonly refused: boolean;
  constructor(message: string, details: Protocol.ExceptionDetails) {
    super(message);
    this.refused = /EvalError: Possible side-effect/.test(details.exception?.description ?? message);
  }
}

const NOWHERE: PointState = { state: 'never', why: 'Nothing runs on this line, or below it.' };
const isTop = (frame: Protocol.CallFrame) =>
  frame.scopeChain[0]?.type === 'module' ||
  (frame.functionLocation?.lineNumber === 0 && frame.functionLocation.columnNumber === 0);
const textOf = (thrown: Remote): string =>
  thrown.subtype === 'error' || thrown.description?.includes('\n    at ')
    ? messageOf(thrown.description ?? '')
    : thrown.type === 'string'
      ? String(thrown.value)
      : (thrown.description ?? String(thrown.value));
