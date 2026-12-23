/**
 * One debugged program, in the words of `DriverSession`, on top of the Debug Adapter Protocol. Python and
 * Go build on this and only add what's special about them.
 *
 * A program can start others that are followed too. Each has its own connection (a `Peer`), and its own
 * numbers for threads, frames and values, so everything handed out here gets a name of its own.
 */
import type { DebugProtocol } from '@vscode/debugprotocol';
import {
  AppError,
  type DebugSession,
  type DebugValue,
  type StepKind,
  type StopOnErrors,
} from '../../../shared';
import type {
  DriverBreakpoint,
  DriverEvents,
  DriverFrame,
  DriverPause,
  DriverScope,
  DriverSession,
  DriverStart,
} from '../driver';
import type { DapClient } from './client';
import { ownPath } from './paths';

export type Variable = DebugProtocol.Variable;
export type Frame = DebugProtocol.StackFrame;
export type Stopped = DebugProtocol.StoppedEvent['body'];
type Told = { state: 'set' | 'never' | 'waiting'; why?: string; line?: number };

/** One program under one debugger. */
export interface Peer {
  key: number;
  client: DapClient;
  /** For programs the first one started. */
  name: string | null;
  paused: boolean;
  /** Goes up with every stop and every going on. */
  turn: number;
  /** Goes up when the debugger forgets its numbers although nothing went on. */
  fresh: number;
  threads: Map<number, string>;
  thread: number;
  /** The debugger's number of a breakpoint to ours. */
  numbers: Map<number, string>;
  pause: DriverPause | null;
  /** It knows about breakpoints now. */
  ready: boolean;
  /** The system's number of the program. */
  pid?: number;
}
export interface HeldFrame {
  id: string;
  peer: Peer;
  thread: number;
  index: number;
  raw: number;
  fresh: number;
}
/** A value that can be looked into. */
export interface Held {
  peer: Peer;
  frame: HeldFrame | null;
  ref: number;
  fresh: number;
  /** What to type to get it again. */
  text?: string;
  type?: string;
  /** Its place among the scopes of its frame. */
  scope?: number;
  /** How many there are, when the debugger can give a part of them. */
  indexed?: number;
  /** The debugger's name for a thing inside, where ours differs. */
  names?: Map<string, string>;
  /** What to type to get a thing inside. */
  texts?: Map<string, string>;
  /** Computed only when somebody opens it. */
  lazy?: boolean;
}
export type Shown = Omit<DebugValue, 'ref'>;
/** Around the name of a breakpoint, in front of what it writes down. Nobody prints this. */
const MARK = '\u0001';

export const TOO_LATE = () =>
  new AppError('moved-on', 'The program went on since then.', 'Look at it again at the next stop.');
const RUNNING = () => new AppError('running', "It's running.", 'Pause it first, or wait for a breakpoint.');

export const INITIALIZE = {
  clientID: 'blueprint',
  linesStartAt1: true,
  columnsStartAt1: true,
  pathFormat: 'path',
  supportsVariableType: true,
  supportsVariablePaging: true,
  supportsRunInTerminalRequest: true,
};
const QUICK = 15_000;
const PAUSES_WITHIN = 2500;
/** Going into and out of packages on one line ends somewhere, even in very long lines. */
const MOST_DETOURS = 40;

export interface SessionParts {
  title: string;
  start: DriverStart;
  events: DriverEvents;
}

export abstract class DapSession implements DriverSession {
  readonly title: string;
  readonly can: DebugSession['can'] = { setValue: true, conditions: true, logs: true };
  protected readonly events: DriverEvents;
  protected readonly start: DriverStart;
  protected peers: Peer[] = [];
  protected files: Map<string, DriverBreakpoint[]>;
  protected errors: StopOnErrors;
  protected stopping = false;
  private made = 0;
  private held = new Map<string, Held>();
  private frames = new Map<string, HeldFrame>();
  private count = 0;
  private told = new Map<string, Map<Peer, Told>>();
  private rounds = new Map<string, number>();
  /** A line to run to, once. */
  private to: { file: string; line: number } | null = null;
  private last: Peer | null = null;
  private isOver = false;
  private exitCode: number | undefined;

  constructor(parts: SessionParts) {
    this.title = parts.title;
    this.start = parts.start;
    this.events = parts.events;
    this.files = new Map(parts.start.breakpoints);
    this.errors = parts.start.stopOnErrors;
  }

  // What a language adds.

  /** What to stop at for "stop on errors". */
  protected abstract errorStops(when: StopOnErrors): { filters: string[]; functions?: string[] };
  protected abstract showFrame(frame: Frame): Pick<DriverFrame, 'name' | 'file' | 'system'>;
  /** Null for lines that are only there for the debugger. */
  protected abstract show(variable: Variable, parent: Held): Shown | null;
  /** Ends the programs themselves. */
  protected abstract endPrograms(): Promise<void>;
  abstract evaluate(text: string, options: { frameId?: string; look?: boolean }): Promise<DebugValue>;
  abstract type(text: string): Promise<void>;

  protected showThread(name: string, peer: Peer): string {
    return peer.name ? `${peer.name}, ${name}` : name;
  }
  protected showScope(scope: DebugProtocol.Scope): { name: string; open: boolean } {
    return { name: scope.name, open: !scope.expensive };
  }
  /** Why a line can't be reached, in plain words. */
  protected whyNever(message: string): string {
    return message;
  }
  protected why(stopped: Stopped, hit: string | undefined): DriverPause['why'] {
    if (stopped.reason === 'exception') return 'exception';
    if (stopped.reason === 'entry') return 'start';
    if (stopped.reason === 'pause') return 'pause';
    if (hit) return 'breakpoint';
    return /breakpoint/.test(stopped.reason) ? 'statement' : 'step';
  }
  protected async errorText(stopped: Stopped, _peer: Peer): Promise<string | undefined> {
    return stopped.description ?? stopped.text;
  }
  /** What the debugger prints, apart from what breakpoints write down. */
  protected said(_body: DebugProtocol.OutputEvent['body']): void {}
  /** True when this stop is nobody's business, and it already goes on. */
  protected async passBy(_peer: Peer, _stopped: Stopped): Promise<boolean> {
    return false;
  }

  private stepping: { kind: StepKind; detours: number; back: boolean } | null = null;
  /**
   * For debuggers that know no "my code only". A step that ends in a package goes back out, and further in
   * from there. True when it already goes on.
   */
  protected async aroundOthers(peer: Peer, stopped: Stopped): Promise<boolean> {
    const { stepping } = this;
    if (stopped.reason !== 'step' || !stepping) {
      this.stepping = null;
      return false;
    }
    const frames = await this.rawStack(peer, peer.thread, 200).catch(() => []);
    const skipped = (frame: Frame | undefined) => !!frame && this.isOthers(frame);
    if (stepping.detours < MOST_DETOURS && skipped(frames[0])) {
      stepping.detours++;
      // Nothing of the project is left below: the function that was stepped through has ended.
      const way = frames.every(skipped) ? 'continue' : this.wayOut(frames, stepping.kind);
      stepping.back = way === 'stepOut';
      await this.quietly(peer, way);
      return true;
    }
    if (stepping.back && stepping.kind === 'into') {
      stepping.back = false;
      await this.quietly(peer, 'stepIn');
      return true;
    }
    this.stepping = null;
    return false;
  }

  /** Whether nobody wants to stop there on the way through. */
  protected isOthers({ source }: Frame): boolean {
    return !!source?.path && this.start.skip(source.path);
  }

  /** False for debuggers that can't count and can't write anything down. Then it happens here. */
  protected readonly countsItself: boolean = true;
  private passed = new Map<string, number>();
  /** Whether somebody wants to stop at this breakpoint, this time. */
  protected async isMeant(peer: Peer): Promise<boolean> {
    const [top] = await this.rawStack(peer, peer.thread, 1).catch(() => []);
    const here = [...this.files].find(([file]) => samePath(top?.source?.path, file))?.[1] ?? [];
    const points = here.filter(({ line }) => line === top?.line);
    if (!points.length || !top) return true;
    let stops = false;
    for (const point of points) {
      const times = (this.passed.get(point.id) ?? 0) + 1;
      this.passed.set(point.id, times);
      if (times < (point.after ?? 1)) continue;
      if (point.log) await this.writeDown(peer, point, top);
      else stops = true;
    }
    return stops;
  }
  protected isAnswer(_body: DebugProtocol.EvaluateResponse['body']): boolean {
    return true;
  }
  protected async writeDown(peer: Peer, point: DriverBreakpoint, { id, source, line }: Frame): Promise<void> {
    const texts = await Promise.all(
      (point.log ?? '').split(/\{([^{}]*)\}/).map(async (part, index) => {
        if (index % 2 === 0) return part;
        const asked = { expression: part, frameId: id, context: 'watch' };
        const body = await peer.client
          .request<DebugProtocol.EvaluateResponse['body']>('evaluate', asked, 5000)
          .catch(() => null);
        return body && this.isAnswer(body) ? body.result.replace(/^"(.*)"$/s, '$1') : `{${part}?}`;
      }),
    );
    this.events.line({ kind: 'log', text: texts.join(''), file: source?.path, line });
    this.hit(point.id);
  }
  /** Goes on past something. Somebody who takes a step still wants to get there. */
  protected goPast(peer: Peer): Promise<void> {
    const kind = this.stepping?.kind;
    return this.quietly(peer, kind ? { over: 'next', into: 'stepIn', out: 'stepOut' }[kind] : 'continue');
  }

  /** The way out of a function nobody wants to be in. */
  protected wayOut(_frames: Frame[], _kind: StepKind): string {
    return 'stepOut';
  }

  // Joining programs.

  /** Says hello, sets everything that has to be there before the first line, and lets it run. */
  protected async join(
    client: DapClient,
    name: string | null,
    how: {
      command: 'launch' | 'attach';
      args: object;
      adapter: string;
      /** GDB until 15 runs the program as soon as it hears of it, so everything else is said before that. */
      last?: boolean;
    },
  ): Promise<Peer> {
    const peer: Peer = {
      key: this.made++,
      client,
      name,
      paused: false,
      turn: 0,
      fresh: 0,
      threads: new Map(),
      thread: 0,
      numbers: new Map(),
      pause: null,
      ready: false,
    };
    this.peers.push(peer);
    this.listen(peer);
    // It can come together with the answer to hello.
    const ready = new Promise<void>((resolve) => client.on('initialized', () => resolve()));
    await client.request('initialize', { ...INITIALIZE, adapterID: how.adapter }, QUICK * 2);
    const launch = () => {
      const started = client.request(how.command, how.args);
      started.catch(() => {});
      return started;
    };
    let started = how.last ? null : launch();
    await (started ? Promise.race([ready, started.then(() => ready)]) : ready);
    peer.ready = true;
    await this.configure(peer);
    if (peer.key === 0) this.events.running();
    if (started) await client.request('configurationDone', {}, QUICK);
    // It hangs when something comes while it begins, and this would say nothing new to it.
    started ??= launch();
    await started;
    return peer;
  }
  /** Building and starting can take minutes. It goes on by itself, so the person can stop it. */
  begin(join: () => Promise<unknown>): void {
    void join().catch(async (error: unknown) => {
      // When the debugger is gone, `left` already tells the end.
      if (this.isOver || this.stopping || (error instanceof AppError && error.code === 'debugger-gone'))
        return;
      const text = this.whyNotStarted(error instanceof Error ? error.message : String(error));
      if (text) this.events.line({ kind: 'problem', text });
      this.peers = [];
      await this.finish((await this.whenOver(undefined)) || 1);
    });
  }
  protected whyNotStarted(message: string): string {
    return message;
  }
  protected async configure(peer: Peer): Promise<void> {
    await Promise.all([...this.files.keys()].map((file) => this.sendBreakpoints(peer, file)));
    await this.sendErrorStops(peer);
  }

  private listen(peer: Peer) {
    const { client } = peer;
    client.on<Stopped>('stopped', (body) => void this.stopped(peer, body).catch(() => {}));
    client.on<DebugProtocol.ContinuedEvent['body']>('continued', () => {
      if (peer.paused) this.wentOn(peer);
    });
    client.on<DebugProtocol.ThreadEvent['body']>('thread', (body) => {
      if (body.reason === 'exited') peer.threads.delete(body.threadId);
      else if (!peer.threads.has(body.threadId)) peer.threads.set(body.threadId, '');
      this.threadsSoon(peer);
    });
    client.on<DebugProtocol.BreakpointEvent['body']>('breakpoint', ({ breakpoint }) => {
      const id = breakpoint.id === undefined ? undefined : peer.numbers.get(breakpoint.id);
      const from = id && this.ours(id);
      if (from) this.tell(peer, from.asked, breakpoint);
    });
    client.on<DebugProtocol.ExitedEvent['body']>('exited', (body) => {
      if (peer === this.peers[0]) this.exitCode = body.exitCode;
    });
    client.on<DebugProtocol.ProcessEvent['body']>('process', (body) => {
      peer.pid ??= body.systemProcessId;
    });
    client.on<DebugProtocol.OutputEvent['body']>('output', (body) => {
      const [, id, text] = body.output.split(MARK);
      const from = id && this.ours(id);
      if (!from || text === undefined) return this.said(body);
      this.events.line({
        kind: 'log',
        text: this.logged(text.trimEnd()),
        file: from.file,
        line: from.asked.line,
      });
      this.hit(id);
    });
    client.on('terminated', () => this.left(peer));
    client.onClose(() => this.left(peer));
  }

  // Breakpoints.

  private ours(id: string) {
    for (const [file, list] of this.files) {
      const asked = list.find((b) => b.id === id);
      if (asked) return { file, asked };
    }
    return null;
  }

  async setBreakpoints(file: string, list: DriverBreakpoint[]): Promise<void> {
    for (const old of this.files.get(file) ?? []) {
      if (!list.some((b) => b.id === old.id)) this.told.delete(old.id);
    }
    if (list.length) this.files.set(file, list);
    else this.files.delete(file);
    await Promise.all(this.peers.map((peer) => this.sendBreakpoints(peer, file)));
  }
  protected async sendBreakpoints(peer: Peer, file: string): Promise<void> {
    if (peer.client.closed || !peer.ready) return;
    const key = `${peer.key} ${file}`;
    const round = (this.rounds.get(key) ?? 0) + 1;
    this.rounds.set(key, round);
    const to = this.to?.file === file ? this.to.line : null;
    // Running to a line stops there whatever a condition says.
    const list = (this.files.get(file) ?? []).filter((b) => b.line !== to);
    const breakpoints: DebugProtocol.SourceBreakpoint[] = list.map((b) => ({
      line: b.line,
      condition: b.when?.trim() || undefined,
      hitCondition: this.countsItself && b.after && b.after > 1 ? this.afterText(b.after) : undefined,
      logMessage: this.countsItself && b.log ? `${MARK}${b.id}${MARK}${this.logText(b.log)}` : undefined,
    }));
    if (to !== null) breakpoints.push({ line: to });
    const body = await peer.client.request<DebugProtocol.SetBreakpointsResponse['body']>(
      'setBreakpoints',
      { source: { path: file }, breakpoints },
      QUICK,
    );
    // Somebody changed them again meanwhile. That answer counts.
    if (this.rounds.get(key) !== round) return;
    list.forEach((asked, index) => {
      const got = body.breakpoints?.[index];
      if (!got) return;
      if (got.id !== undefined) peer.numbers.set(got.id, asked.id);
      this.tell(peer, asked, got);
    });
  }
  /** "From the nth time on", as the debugger wants to hear it. */
  protected afterText(times: number): string {
    return `>= ${times}`;
  }
  /** Both debuggers put values in with `%s`, so a `%` of the person's own can need another. */
  protected logText(text: string): string {
    return text.replaceAll('%', '%%');
  }
  protected logged(text: string): string {
    return text;
  }
  private tell(peer: Peer, asked: DriverBreakpoint, got: DebugProtocol.Breakpoint) {
    const line = got.line ?? asked.line;
    const told: Told = got.verified
      ? // Further down, the breakpoint goes along. Further up there was no code left to go to.
        {
          state: 'set',
          ...(line > asked.line && { line }),
          ...(line < asked.line && { why: `It stops at line ${line}.` }),
        }
      : { state: 'never', why: this.whyNever(got.message ?? 'The program never gets here.') };
    const all = this.told.get(asked.id) ?? new Map<Peer, Told>();
    all.set(peer, told);
    this.told.set(asked.id, all);
    // One of several programs being able to reach it is enough.
    const best = [...all.values()].find((t) => t.state === 'set') ?? told;
    this.events.breakpoint(asked.id, best);
  }
  protected hit(id: string) {
    this.events.breakpoint(id, { state: 'set', hit: true });
  }

  async setStopOnErrors(when: StopOnErrors): Promise<void> {
    this.errors = when;
    await Promise.all(this.peers.map((peer) => this.sendErrorStops(peer)));
  }
  private async sendErrorStops(peer: Peer): Promise<void> {
    if (peer.client.closed || !peer.ready) return;
    const { filters, functions } = this.errorStops(this.errors);
    await peer.client.request('setExceptionBreakpoints', { filters }, QUICK);
    if (functions) await this.sendFunctions(peer, functions);
  }
  protected async sendFunctions(peer: Peer, names: string[]): Promise<void> {
    await peer.client.request(
      'setFunctionBreakpoints',
      { breakpoints: names.map((name) => ({ name })) },
      QUICK,
    );
  }

  // Stopping and going on.

  private async stopped(peer: Peer, body: Stopped): Promise<void> {
    peer.paused = true;
    peer.pause = null;
    peer.thread = body.threadId ?? [...peer.threads.keys()][0] ?? 0;
    const turn = ++peer.turn;
    this.forget(peer);
    if (await this.passBy(peer, body)) return;
    await this.refreshThreads(peer);
    if (peer.turn !== turn) return;

    const to = this.to;
    let hits = (body.hitBreakpointIds ?? []).flatMap((n) => peer.numbers.get(n) ?? []);
    if ((/breakpoint/.test(body.reason) && !hits.length) || to) {
      const [top] = await this.rawStack(peer, peer.thread, 1).catch(() => []);
      if (peer.turn !== turn) return;
      const here = top?.source?.path ? this.breakpointsAt(top.source.path, top.line) : [];
      if (!hits.length || (to && samePath(top?.source?.path, to.file) && top?.line === to.line)) hits = here;
    }
    if (to) {
      this.to = null;
      for (const other of this.peers) void this.sendBreakpoints(other, to.file).catch(() => {});
    }
    const why = to && !hits.length && /breakpoint/.test(body.reason) ? 'step' : this.why(body, hits[0]);
    const text = why === 'exception' ? await this.errorText(body, peer) : undefined;
    if (peer.turn !== turn) return;
    for (const id of why === 'breakpoint' ? hits : []) this.hit(id);
    peer.pause = { threadId: this.threadName(peer, peer.thread), why, breakpointId: hits[0], text };
    this.last = peer;
    clearTimeout(this.slow);
    this.tellThreads();
    this.events.paused(peer.pause);
  }
  private breakpointsAt(file: string, line: number): string[] {
    for (const [path, list] of this.files) {
      if (samePath(path, file)) return list.filter((b) => b.line === line && !b.log).map((b) => b.id);
    }
    return [];
  }

  /** Nothing from the last stop can be asked for any more. */
  private forget(peer: Peer) {
    for (const [id, held] of this.held) if (held.peer === peer) this.held.delete(id);
    for (const [id, frame] of this.frames) if (frame.peer === peer) this.frames.delete(id);
  }
  private wentOn(peer: Peer) {
    peer.paused = false;
    peer.pause = null;
    peer.turn++;
    this.forget(peer);
    this.tellThreads();
    if (this.peers.some((p) => p.paused)) this.events.running(this.threadName(peer, peer.thread));
    else this.events.running();
  }
  /** Goes on without telling anybody, because nobody knew it had stopped. */
  protected async quietly(peer: Peer, command: string, args: object = {}): Promise<void> {
    peer.paused = false;
    await peer.client.request(command, { threadId: peer.thread, ...args });
  }
  protected async move(peer: Peer, command: string, thread: number): Promise<void> {
    const before = peer.pause;
    this.wentOn(peer);
    const turn = peer.turn;
    try {
      await peer.client.request(command, { threadId: thread });
    } catch (error) {
      if (peer.turn === turn && !peer.client.closed && before) {
        peer.paused = true;
        peer.pause = before;
        this.tellThreads();
        this.events.paused(before);
      }
      if (!peer.client.closed) throw error;
    }
  }

  async pause(): Promise<void> {
    await Promise.all(
      this.peers
        .filter((peer) => !peer.paused && !peer.client.closed)
        .map((peer) => peer.client.request('pause', { threadId: [...peer.threads.keys()][0] ?? 1 }, QUICK)),
    );
    clearTimeout(this.slow);
    this.slow = setTimeout(() => {
      if (this.isOver || this.stopping || this.peers.some((peer) => peer.paused)) return;
      const text = "It's waiting for something, and pauses as soon as it gets to its next line.";
      this.events.line({ kind: 'app', text });
    }, PAUSES_WITHIN);
    this.slow.unref();
  }
  /** Many programs can only stop between two lines, and one line can take for ever. */
  private slow: NodeJS.Timeout | undefined;
  async goOn(threadId?: string): Promise<void> {
    this.stepping = null;
    const peers = threadId ? [this.find(threadId).peer] : this.peers;
    await Promise.all(peers.filter((p) => p.paused).map((peer) => this.move(peer, 'continue', peer.thread)));
  }
  async step(kind: StepKind, threadId?: string): Promise<void> {
    const { peer, thread } = this.pausedAt(threadId);
    this.stepping = { kind, detours: 0, back: false };
    await this.move(peer, { over: 'next', into: 'stepIn', out: 'stepOut' }[kind], thread);
  }
  async runTo(file: string, line: number): Promise<void> {
    this.to = { file, line };
    await Promise.all(this.peers.map((peer) => this.sendBreakpoints(peer, file)));
    await this.goOn();
  }

  // Threads.

  protected threadName(peer: Peer, thread: number): string {
    return peer.key === 0 ? String(thread) : `${peer.key}:${thread}`;
  }
  private find(threadId: string): { peer: Peer; thread: number } {
    const [first, second] = threadId.split(':');
    const key = second === undefined ? 0 : Number(first);
    const peer = this.peers.find((p) => p.key === key);
    if (!peer) throw new AppError('gone', "That part of the program isn't running any more.");
    return { peer, thread: Number(second ?? first) };
  }
  protected pausedAt(threadId?: string): { peer: Peer; thread: number } {
    const at = threadId
      ? this.find(threadId)
      : (() => {
          const peer = this.last?.paused ? this.last : this.peers.find((p) => p.paused);
          return peer && { peer, thread: peer.thread };
        })();
    if (!at?.peer.paused) throw RUNNING();
    return at;
  }
  private waitingForThreads = new Set<Peer>();
  private threadsSoon(peer: Peer) {
    if (this.waitingForThreads.has(peer)) return;
    this.waitingForThreads.add(peer);
    setTimeout(() => {
      this.waitingForThreads.delete(peer);
      if (this.isOver || peer.client.closed) return;
      void this.refreshThreads(peer).then(
        () => this.tellThreads(),
        () => {},
      );
    }, 60).unref();
  }
  protected async refreshThreads(peer: Peer): Promise<void> {
    const { threads } = await peer.client
      .request<DebugProtocol.ThreadsResponse['body']>('threads', {}, QUICK)
      .catch(() => ({ threads: null }));
    if (threads) peer.threads = new Map(threads.map((t) => [t.id, t.name]));
  }
  private tellThreads() {
    if (this.isOver) return;
    const list: DebugSession['threads'] = [];
    for (const peer of this.peers) {
      const all = [...peer.threads].sort(
        (a, b) => Number(b[0] === peer.thread) - Number(a[0] === peer.thread),
      );
      // A program can have thousands. Nobody reads them all.
      for (const [id, name] of (peer.paused ? all : [...peer.threads]).slice(0, 200)) {
        list.push({
          id: this.threadName(peer, id),
          name: this.showThread(name || `Thread ${id}`, peer),
          paused: peer.paused,
        });
      }
    }
    this.events.threads(list);
  }

  // Looking at things.

  protected async rawStack(peer: Peer, thread: number, levels: number): Promise<Frame[]> {
    const body = await peer.client.request<DebugProtocol.StackTraceResponse['body']>(
      'stackTrace',
      { threadId: thread, startFrame: 0, levels },
      QUICK,
    );
    const frames = body.stackFrames ?? [];
    for (const { source } of frames) if (source?.path) source.path = ownPath(source.path);
    return frames;
  }
  async stack(threadId?: string): Promise<DriverFrame[]> {
    const { peer, thread } = this.pausedAt(threadId);
    const turn = peer.turn;
    const frames = await this.rawStack(peer, thread, 200);
    if (peer.turn !== turn) throw TOO_LATE();
    return frames.map((frame, index) => {
      const id = `${peer.key}.${turn}.${thread}.${index}`;
      this.frames.set(id, { id, peer, thread, index, raw: frame.id, fresh: peer.fresh });
      return { id, line: frame.line, column: Math.max(1, frame.column), ...this.showFrame(frame) };
    });
  }
  /** The debugger's number for a frame, asked for again when it forgot. */
  protected async rawFrame(frame: HeldFrame): Promise<number> {
    if (frame.fresh !== frame.peer.fresh) {
      const again = (await this.rawStack(frame.peer, frame.thread, frame.index + 1))[frame.index];
      if (!again) throw TOO_LATE();
      frame.raw = again.id;
      frame.fresh = frame.peer.fresh;
    }
    return frame.raw;
  }
  /** The frame to work in: the one asked for, or the top one of where it stopped. */
  protected async frameFor(frameId?: string): Promise<HeldFrame> {
    if (frameId) {
      const frame = this.frames.get(frameId);
      if (!frame) throw this.peers.some((p) => p.paused) ? TOO_LATE() : RUNNING();
      return frame;
    }
    const [top] = await this.stack();
    const frame = top && this.frames.get(top.id);
    if (!frame) throw RUNNING();
    return frame;
  }
  async scopes(frameId: string): Promise<DriverScope[]> {
    const frame = await this.frameFor(frameId);
    const { peer } = frame;
    return (await this.rawScopes(frame)).map((scope, index) => ({
      ...this.showScope(scope),
      value: '',
      size: scope.namedVariables,
      ref: this.hold({
        peer,
        frame,
        ref: scope.variablesReference,
        fresh: peer.fresh,
        scope: index,
        type: scope.name,
      }),
    }));
  }

  private async rawScopes(frame: HeldFrame): Promise<DebugProtocol.Scope[]> {
    const frameId = await this.rawFrame(frame);
    const { client } = frame.peer;
    const body = await client.request<DebugProtocol.ScopesResponse['body']>('scopes', { frameId }, QUICK);
    return body.scopes ?? [];
  }
  protected hold(held: Held): string {
    const id = `v${++this.count}`;
    this.held.set(id, held);
    return id;
  }
  protected holding(ref: string): Held {
    const held = this.held.get(ref);
    if (!held) throw TOO_LATE();
    return held;
  }
  /** The debugger's number for a value, asked for again when it forgot. */
  protected async rawRef(held: Held): Promise<number> {
    if (held.fresh !== held.peer.fresh) {
      if (!held.frame) throw TOO_LATE();
      if (held.scope !== undefined)
        held.ref = (await this.rawScopes(held.frame))[held.scope]?.variablesReference ?? 0;
      else held.ref = held.text ? (await this.ask(held.text, held.frame, 'watch')).variablesReference : 0;
      if (!held.ref) throw TOO_LATE();
      held.fresh = held.peer.fresh;
    }
    return held.ref;
  }
  protected ask(text: string, frame: HeldFrame, context: string) {
    return this.rawFrame(frame).then((frameId) =>
      frame.peer.client.request<DebugProtocol.EvaluateResponse['body']>('evaluate', {
        expression: text,
        frameId,
        context,
      }),
    );
  }
  protected async variables(held: Held, page?: object): Promise<Variable[]> {
    const body = await held.peer.client.request<DebugProtocol.VariablesResponse['body']>('variables', {
      variablesReference: await this.rawRef(held),
      ...page,
    });
    return body.variables ?? [];
  }
  protected toValue(variable: Variable, parent: Held): DebugValue | null {
    const shown = this.show(variable, parent);
    if (!shown) return null;
    if (shown.name !== variable.name) {
      parent.names ??= new Map();
      parent.names.set(shown.name, variable.name);
    }
    if (variable.evaluateName) {
      parent.texts ??= new Map();
      parent.texts.set(shown.name, variable.evaluateName);
    }
    const ref = variable.variablesReference
      ? this.hold({
          peer: parent.peer,
          frame: parent.frame,
          ref: variable.variablesReference,
          fresh: parent.peer.fresh,
          text: variable.evaluateName,
          type: variable.type,
          indexed: variable.indexedVariables,
        })
      : null;
    return { ref, ...(variable.indexedVariables ? { size: variable.indexedVariables } : {}), ...shown };
  }
  /** An answer to a question, as a value. */
  protected answer(text: string, frame: HeldFrame, body: DebugProtocol.EvaluateResponse['body']): DebugValue {
    const { peer } = frame;
    const variable: Variable = { ...body, name: text, value: body.result, evaluateName: text };
    const { canSet: _, ...value } = this.toValue(variable, { peer, frame, ref: 0, fresh: peer.fresh }) ?? {
      ref: null,
      value: body.result,
    };
    return { ...value, name: text } as DebugValue;
  }
  async inside(ref: string, from: number, count: number): Promise<{ values: DebugValue[]; more: boolean }> {
    const held = this.holding(ref);
    if (held.indexed && from >= held.indexed) return { values: [], more: false };
    // One more than asked for, to know whether there is more. Past the end some give an error, or things
    // that aren't there.
    const part = held.indexed
      ? { filter: 'indexed', start: from, count: Math.min(count + 1, held.indexed - from) }
      : undefined;
    const got = await this.variables(held, part);
    const page = part ? got : got.slice(from, from + count + 1);
    return { values: this.toValues(page.slice(0, count), held), more: page.length > count };
  }
  protected toValues(variables: Variable[], parent: Held): DebugValue[] {
    return variables.flatMap((variable) => this.toValue(variable, parent) ?? []);
  }
  async setValue(ref: string, name: string, value: string): Promise<DebugValue> {
    const held = this.holding(ref);
    const variablesReference = await this.rawRef(held);
    const body = await held.peer.client
      .request<DebugProtocol.SetVariableResponse['body']>(
        'setVariable',
        { variablesReference, name: held.names?.get(name) ?? name, value },
        QUICK,
      )
      .catch(async (error: Error) => {
        throw new AppError(
          'not-set',
          `${name} couldn't be changed.`,
          await this.whyNotSet(error, held, value),
        );
      });
    // Older versions of LLDB call it something else.
    const now = body.value ?? (body as { result?: string }).result ?? value;
    const variable: Variable = {
      ...body,
      name,
      value: now,
      variablesReference: body.variablesReference ?? 0,
    };
    const shown = this.toValue(variable, { ...held, names: undefined });
    return { ...(shown ?? { ref: null, value: now }), name, canSet: true };
  }

  protected async whyNotSet(error: Error, _held: Held, _value: string): Promise<string | undefined> {
    return error.message;
  }

  // The end.

  async stop(): Promise<void> {
    if (this.isOver) return;
    this.stopping = true;
    await this.endPrograms().catch(() => {});
    await this.finish(null);
  }
  private left(peer: Peer) {
    const index = this.peers.indexOf(peer);
    if (index < 0) return;
    if (index > 0 || this.peers.length > 1) {
      // One of several. The others go on.
      this.peers.splice(index, 1);
      peer.client.close();
      this.forget(peer);
      this.tellThreads();
      if (peer.paused && !this.peers.some((p) => p.paused)) this.events.running();
      return;
    }
    this.peers = [];
    if (this.exitCode === undefined && !this.stopping && peer.client.closed && !this.quit())
      this.events.line({
        kind: 'problem',
        text: 'The debugger stopped working, and the program ended with it.',
      });
    void this.whenOver(this.exitCode).then((code) => this.finish(code));
  }
  /** The program itself is known to have ended. */
  protected quit(): boolean {
    return false;
  }
  /** The debugger is gone. Waits for the last words of the program, and says how it ended. */
  protected async whenOver(exitCode: number | undefined): Promise<number | null> {
    return exitCode ?? 1;
  }
  protected async finish(code: number | null): Promise<void> {
    if (this.isOver) return;
    this.isOver = true;
    clearTimeout(this.slow);
    if (!this.stopping) await this.endPrograms().catch(() => {});
    for (const peer of this.peers) peer.client.close();
    this.peers = [];
    this.held.clear();
    this.frames.clear();
    this.events.ended(this.stopping ? null : code);
  }
  protected get followed(): readonly Peer[] {
    return this.peers;
  }
}

/** Windows and macOS write the same file in different ways. */
export function samePath(a: string | undefined, b: string): boolean {
  if (!a) return false;
  if (a === b) return true;
  if (process.platform === 'linux') return false;
  const plain = (text: string) => text.replace(/\\/g, '/').toLowerCase();
  return plain(a) === plain(b);
}
