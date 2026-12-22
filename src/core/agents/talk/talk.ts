/** One conversation with one agent: its turns, what's waiting, what it asked, and stopping it. */
import type {
  Actor,
  AgentSession,
  ApiEvents,
  ChatItem,
  ConnectedAgent,
  ProjectPath,
  PromptInput,
  Settings,
} from '../../../shared';
import { AppError, baseName, newId, system, toProjectPath } from '../../../shared';
import type { Emitter } from '../../emitter';
import { rewrite, textOf } from '../../files/text';
import { type Folder, toText } from '../../platform';
import type { AgentDriver, AskInput, DriverContext, DriverSession, TurnResult } from '../../ports';
import type { OpenProject } from '../../project';
import { troubleOf } from '../fix';
import { merge3 } from '../swarm/merge';
import { ItemBatch, Latest } from './batch';
import { recap } from './recap';
import { judge, leaves, mustAsk, plainToSee, titleFrom } from './rules';
import type { Allowances, Transcripts } from './transcripts';

type Tool = Extract<ChatItem, { type: 'tool' }>;
type Ask = Extract<ChatItem, { type: 'ask' }>;
type You = Extract<ChatItem, { type: 'you' }>;

/** How much of a step's output travels with the conversation. The rest waits for "Show all". */
export const OUTPUT_SHOWN = 12_000;
const OUTPUT_KEPT = 5_000_000;
const EDIT_SHOWN = 600_000;
/** How long an agent gets to stop by itself before it's closed. */
export const STOP_PATIENCE = 4000;

export interface TalkHome {
  project: OpenProject;
  emitter: Emitter;
  transcripts: Transcripts;
  allowances: Allowances;
  settings(): Settings;
  agent(id: string): Promise<ConnectedAgent>;
  driverFor(agent: ConnectedAgent): AgentDriver;
  key(agentId: string): Promise<string | null>;
  turnBegan(talk: Talk): void;
  turnEnded(talk: Talk, result: TurnResult, momentId?: string): void;
  /** For own copies: a note about code that isn't in the project yet. */
  keepNote?: (talk: Talk, draft: Parameters<DriverContext['addNote']>[0]) => void;
}
/** Where an agent works when it has its own copy of the project. */
export interface OwnCopy {
  folder: Folder;
  root: string | null;
}
export interface Extra {
  from?: You['from'];
  /** Said to the agent around the message, for example the rest of the swarm's plan. */
  told?: string;
}

interface Turn {
  stopped: boolean;
  /** The program itself broke, instead of telling about a problem. */
  broke: boolean;
  done: boolean;
  /** Ends the turn from outside when the agent won't. */
  force: (result: TurnResult) => void;
  forced: Promise<TurnResult>;
  ended: Promise<void>;
  end: () => void;
}
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
const now = () => new Date().toISOString();
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const within = async (work: Promise<unknown>, ms: number): Promise<boolean> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const done = await Promise.race([work.then(() => true as const), late]);
  clearTimeout(timer);
  return done;
};

export class Talk {
  session: AgentSession;
  private items: ChatItem[] | null;
  private driver: DriverSession | null = null;
  private starting: Promise<DriverSession> | null = null;
  /** The program was just started and hasn't heard anything yet. */
  private fresh = false;
  /** Closes the door on a program that was let go: nothing it says or writes counts anymore. */
  private door: { open: boolean } = { open: false };
  private turn: Turn | null = null;
  private asks = new Map<string, { item: Ask; settle: (optionId: string, dropped?: boolean) => void }>();
  private queued: Array<{ id: string; input: PromptInput; extra: Extra }> = [];
  private outputs = new Map<string, string>();
  private batch: ItemBatch;
  private focus: Latest<ApiEvents['agents:focus']>;
  /** File texts as this agent last saw them, to notice when someone else changed one since. */
  private seen = new Map<ProjectPath, string>();
  /** Paths a program said it would write by itself this turn. */
  private announced = new Set<ProjectPath>();
  /** Paths written through Blueprint this turn. */
  private wrote = new Set<ProjectPath>();
  private lastDiskChange = 0;
  /** Commands it's running, which can change files without saying so, and when it last did. */
  private commands = new Set<string>();
  /** Steps that change files right now, and which ones. */
  private writing = new Map<string, ProjectPath[]>();
  private writesItself = false;
  private lastCommand = 0;
  /** Changes on their way to the timeline. The turn can't close before they're on it. */
  private telling = new Set<Promise<void>>();
  /** A command ran this turn, and those change files nobody announced. */
  private ranSomething = false;
  private closed = false;

  constructor(
    private home: TalkHome,
    session: AgentSession,
    private actorName: string,
    private options: { items?: ChatItem[]; resume?: string; copy?: OwnCopy } = {},
  ) {
    this.session = session;
    this.items = options.items ?? null;
    this.batch = new ItemBatch((items) =>
      home.emitter.emit('agents:items', { sessionId: session.id, items }),
    );
    this.focus = new Latest((focus) => home.emitter.emit('agents:focus', focus));
  }

  get id() {
    return this.session.id;
  }
  get working() {
    return this.turn !== null;
  }
  get waitingMessages() {
    return this.queued.length;
  }
  get actor(): Extract<Actor, { kind: 'agent' }> {
    return { kind: 'agent', agentId: this.session.agentId, sessionId: this.id, name: this.actorName };
  }
  private get shared() {
    return !this.options.copy;
  }
  private get folder() {
    return this.options.copy?.folder ?? this.home.project.folder;
  }
  private get root() {
    return this.options.copy ? this.options.copy.root : this.home.project.root;
  }

  async transcript(): Promise<ChatItem[]> {
    this.items ??= await this.home.transcripts.read(this.id);
    return this.items;
  }

  /** The same, without keeping it in memory when nobody has it open. */
  async peek(): Promise<ChatItem[]> {
    return this.items ?? this.home.transcripts.read(this.id);
  }

  set(patch: Partial<AgentSession>) {
    // Whoever hears about a new status should already have the entries that led to it.
    this.batch.flush();
    this.session = { ...this.session, ...patch, lastActiveAt: now() };
    if (this.closed) return;
    this.home.emitter.emit('agents:session', this.session);
    this.home.transcripts.saveSession(this.session, this.options.resume);
  }

  // ---- what's said -------------------------------------------------------------------------

  private say(item: ChatItem) {
    this.items ??= [];
    let shown = item;
    if (item.type === 'tool') shown = this.trim(item);
    const items = this.items;
    let index = -1;
    for (let i = items.length - 1; i >= 0 && index === -1; i--) if (items[i]?.id === item.id) index = i;
    if (index === -1) items.push(shown);
    else items[index] = shown;
    this.batch.add(shown);
    if (isSettled(shown)) this.home.transcripts.save(this.id, shown);
  }
  private trim(item: Tool): Tool {
    let next = item;
    if (item.output && item.output.length > OUTPUT_SHOWN) {
      const full = item.output.slice(-OUTPUT_KEPT);
      const head = full.slice(0, 3000);
      const tail = full.slice(-(OUTPUT_SHOWN - 3000));
      this.outputs.set(item.id, full);
      if (isSettled(item)) this.home.transcripts.saveOutput(this.id, item.id, full);
      next = {
        ...next,
        output: `${head}\n\n[${(full.length - OUTPUT_SHOWN).toLocaleString('en')} characters left out here]\n\n${tail}`,
        outputLength: item.output.length,
      };
    }
    if (item.edits.some((e) => (e.before?.length ?? 0) + e.after.length > EDIT_SHOWN)) {
      next = {
        ...next,
        edits: next.edits.filter((e) => (e.before?.length ?? 0) + e.after.length <= EDIT_SHOWN),
      };
    }
    return next;
  }
  async output(itemId: string): Promise<string> {
    const live = this.outputs.get(itemId) ?? (await this.home.transcripts.readOutput(this.id, itemId));
    if (live !== null && live !== undefined) return live;
    const item = (await this.transcript()).find((i) => i.id === itemId);
    return item?.type === 'tool' ? (item.output ?? '') : '';
  }

  noteInterruption(message: string) {
    this.tidy();
    this.say({ id: newId('i'), at: now(), type: 'turn-end', reason: 'stopped', message });
  }

  // ---- sending -----------------------------------------------------------------------------

  /** Sends right away, or puts it in line when a turn is running. */
  async send(input: PromptInput, extra: Extra = {}): Promise<void> {
    await this.transcript();
    if (this.closed) throw new AppError('no-session', 'That conversation has ended.');
    if (this.turn) {
      this.queued.push({ id: newId('q'), input, extra });
      this.showQueue();
      return;
    }
    await this.begin(input, extra);
  }
  private showQueue() {
    const queue = this.queued.filter((q) => q.extra.from !== 'app').map(({ id, input }) => ({ id, input }));
    this.set({ queue: queue.length > 0 ? queue : undefined });
  }
  unqueue(queuedId: string) {
    this.queued = this.queued.filter((q) => q.id !== queuedId);
    this.showQueue();
  }
  async sendQueued() {
    if (this.turn) return;
    const next = this.queued.shift();
    if (!next) return;
    this.showQueue();
    await this.begin(next.input, next.extra);
  }
  async retry() {
    if (this.turn) return;
    const last = (await this.transcript()).findLast((i): i is You => i.type === 'you');
    if (!last) throw new AppError('nothing-to-retry', "There's nothing to try again yet.");
    await this.begin(last.input, { from: last.from, told: last.told }, last);
  }

  private async begin(input: PromptInput, extra: Extra, again?: You) {
    const { project } = this.home;
    const forced = deferred<TurnResult>();
    const ended = deferred<void>();
    const turn: Turn = {
      stopped: false,
      broke: false,
      done: false,
      force: forced.resolve,
      forced: forced.promise,
      ended: ended.promise,
      end: ended.resolve,
    };
    this.turn = turn;
    const first = !this.items?.some((i) => i.type === 'you');
    const you: You = again ?? { id: newId('i'), at: now(), type: 'you', input };
    if (!again) {
      if (extra.from === 'app') you.from = 'app';
      if (extra.told) you.told = extra.told;
      this.say(you);
    }
    const files = (input.attach ?? []).flatMap((a) => ('path' in a ? [a.path] : []));
    const title =
      input.text || files.length > 0 || !input.pictures ? titleFrom(input.text, files) : 'A picture';
    const rename = first && this.session.title === 'New conversation';
    this.set({ status: 'working', problem: undefined, ...(rename ? { title } : {}) });
    this.home.turnBegan(this);
    this.wrote.clear();
    const opened = this.shared
      ? project.history.beginTurn({ sessionId: this.id, actor: this.actor, title, detail: input.text })
      : Promise.resolve();
    if (this.shared) project.attribution.setWorking(this.id, this.actor);
    void this.work(turn, you, extra, opened).then((result) => this.finish(turn, result));
  }

  private async work(turn: Turn, you: You, extra: Extra, opened: Promise<void>): Promise<TurnResult> {
    try {
      await opened;
      const driver = await Promise.race([this.boot(), turn.forced]);
      if ('reason' in driver) return driver;
      if (turn.stopped) return { reason: 'stopped' };
      let text = extra.told ?? you.input.text;
      const fresh = this.fresh;
      this.fresh = false;
      if (fresh && !driver.resumed) {
        const before = (this.items ?? []).slice(0, Math.max(0, (this.items ?? []).indexOf(you)));
        const earlier = recap(before);
        if (earlier) {
          text = `${earlier}\n\n${text}`;
          this.say({ ...you, told: text });
        }
      }
      const result = await Promise.race([driver.send({ ...you.input, text }), turn.forced]);
      return turn.stopped && result.reason === 'done' ? { ...result, reason: 'stopped' } : result;
    } catch (error) {
      turn.broke = true;
      return turn.stopped ? { reason: 'stopped' } : { reason: 'failed', ...troubleOf(error) };
    }
  }

  private async finish(turn: Turn, result: TurnResult) {
    if (turn.done) return;
    turn.done = true;
    this.dropAsks();
    // A program that broke may be gone or confused. The next message starts it again.
    if (turn.broke && result.reason === 'failed') this.letGo();
    this.tidy();
    this.focus.now({ sessionId: this.id, agentId: this.session.agentId, idle: true });
    let momentId: string | undefined;
    if (this.shared) {
      const { project } = this.home;
      try {
        await this.untilQuiet();
        momentId = (await project.history.endTurn(this.id))?.id;
      } catch (error) {
        console.error('[chats] The timeline could not close a turn.', error);
      }
      this.commands.clear();
      this.writing.clear();
      project.attribution.setRunning(this.id, null);
      project.attribution.setWorking(this.id, null);
    }
    this.announced.clear();
    this.ranSomething = false;
    this.say({
      id: newId('i'),
      at: now(),
      type: 'turn-end',
      reason: result.reason,
      message: result.message,
      ...(result.hint ? { hint: result.hint } : {}),
      ...(result.fix ? { fix: result.fix } : {}),
      usage: result.usage,
      momentId,
    });
    this.turn = null;
    const failed = result.reason === 'failed';
    this.set({
      status: failed ? 'failed' : 'ready',
      problem: failed
        ? {
            message: result.message || `${this.actorName} stopped unexpectedly.`,
            hint: result.hint,
            fix: result.fix,
          }
        : undefined,
    });
    turn.end();
    this.home.turnEnded(this, result, momentId);
    if (result.reason === 'done' && !this.turn && !this.closed) await this.sendQueued();
  }

  /** Nothing keeps spinning after a turn: what was still open is closed, marked as not finished. */
  private tidy() {
    for (const item of this.items ?? []) {
      if ((item.type === 'agent' || item.type === 'thought') && item.streaming) {
        this.say({ ...item, streaming: false });
      } else if (item.type === 'tool' && (item.status === 'running' || item.status === 'waiting')) {
        this.say({ ...item, status: 'failed', endedAt: now() });
      } else if (item.type === 'plan') {
        this.home.transcripts.save(this.id, item);
      }
    }
  }

  /** Programs that write files themselves are heard through the folder watcher, a little later. */
  private async untilQuiet() {
    await within(Promise.all(this.telling), 5000);
    const ranCommand = this.ranSomething || Date.now() - this.lastCommand < 1500;
    if (this.announced.size === 0 && this.lastDiskChange === 0 && !ranCommand) return;
    const { project } = this.home;
    for (const path of this.announced) await this.tellProject(path);
    if (project.root === null) return;
    const end = Date.now() + 1500;
    let since = Date.now();
    while (Date.now() < end && Date.now() - since < 220) {
      await wait(40);
      if (this.lastDiskChange > since) since = this.lastDiskChange;
    }
    this.lastDiskChange = 0;
    this.lastCommand = 0;
  }
  /** Someone noticed a change on disk that belongs to this conversation. */
  noticed(path: ProjectPath) {
    this.lastDiskChange = Date.now();
    this.announced.delete(path);
  }
  private async tellProject(path: ProjectPath) {
    const { project } = this.home;
    const there = await project.folder.stat(path);
    if (there?.kind === 'folder') return;
    project.attribution.expect(path, this.actor);
    await project.changed([{ path, type: there ? 'changed' : 'removed', kind: 'file', actor: this.actor }]);
    // The next change to it is somebody else's, unless this one is still on its way to the disk.
    const actor = (await project.history.credited([path])).get(path);
    if (actor?.kind !== 'agent' || actor.sessionId !== this.id) return;
    project.attribution.forget(path, this.actor);
  }

  // ---- stopping ----------------------------------------------------------------------------

  async stop(): Promise<void> {
    const { turn } = this;
    if (!turn || turn.done) return turn?.ended;
    turn.stopped = true;
    this.dropAsks();
    try {
      void Promise.resolve(this.driver?.stop()).catch(() => {});
    } catch {
      // It'll be closed below if it doesn't end by itself.
    }
    if (await within(turn.ended, this.driver ? STOP_PATIENCE : 0)) return;
    this.letGo();
    turn.force({ reason: 'stopped' });
    await turn.ended;
  }
  private letGo() {
    this.seen.clear();
    this.door.open = false;
    this.door = { open: false };
    const { driver } = this;
    this.driver = null;
    this.starting = null;
    try {
      void Promise.resolve(driver?.close()).catch(() => {});
    } catch {
      // Already gone.
    }
  }
  /** The swarm is over. From here on it's an ordinary conversation about the project itself. */
  async leaveSwarm() {
    await this.stop();
    if (this.options.copy) this.letGo();
    this.options.copy = undefined;
    this.set({ swarmId: undefined, workspace: 'shared' });
  }
  /** Closes the program but keeps the conversation. The next message starts it again. */
  async release(options: { evenWorking: boolean }) {
    if (this.turn && !options.evenWorking) return;
    await this.stop();
    this.letGo();
  }
  /** Stops for good. The conversation stays on disk. */
  async close() {
    if (this.closed) return;
    this.queued = [];
    await this.stop();
    this.batch.flush();
    const { driver } = this;
    this.door.open = false;
    this.driver = null;
    this.closed = true;
    if (driver) {
      await within(
        Promise.resolve()
          .then(() => driver.close())
          .catch(() => {}),
        STOP_PATIENCE,
      );
    }
  }

  // ---- the program -------------------------------------------------------------------------

  /** Starts the agent's program when it isn't running. */
  boot(): Promise<DriverSession> {
    if (this.driver) return Promise.resolve(this.driver);
    if (this.starting) return this.starting;
    const starting = this.startProgram().finally(() => {
      if (this.starting === starting) this.starting = null;
    });
    this.starting = starting;
    return starting;
  }
  private async startProgram(): Promise<DriverSession> {
    const agent = await this.home.agent(this.session.agentId);
    this.actorName = agent.name;
    const door = { open: true };
    this.door = door;
    const { model, mode } = this.session;
    const driver = await this.home.driverFor(agent).start(this.context(agent, door));
    if (!door.open || this.closed) {
      void Promise.resolve(driver.close()).catch(() => {});
      throw new AppError('stopped', 'Stopped before it was ready.');
    }
    this.driver = driver;
    this.fresh = true;
    if (model && driver.models?.some((m) => m.id === model)) await driver.setModel?.(model);
    if (mode && driver.modes?.some((m) => m.id === mode)) await driver.setMode?.(mode);
    this.set({
      models: driver.models ?? this.session.models,
      modes: driver.modes ?? this.session.modes,
      pictures: driver.pictures,
    });
    return driver;
  }
  /** Starts the program ahead of the first message, and tells how that went. */
  async warmUp() {
    try {
      await this.boot();
      if (!this.turn) this.set({ status: 'ready' });
    } catch (error) {
      if (this.turn || this.closed) return;
      this.set({ status: 'failed', problem: troubleOf(error) });
    }
  }
  async setModel(model: string) {
    await this.driver?.setModel?.(model);
    this.set({ model });
  }
  async setMode(mode: string) {
    await this.driver?.setMode?.(mode);
    this.set({ mode });
  }

  private context(agent: ConnectedAgent, door: { open: boolean }): DriverContext {
    const { project, settings } = this.home;
    const mustBeOpen = () => {
      if (!door.open) throw new AppError('stopped', `${agent.name} was stopped.`);
    };
    return {
      sessionId: this.id,
      agent,
      actor: this.actor,
      folder: this.shared ? this.watched(this.folder) : this.folder,
      root: this.root,
      isSample: project.isSample,
      resume: this.options.resume,
      remember: (token) => {
        this.options.resume = token;
        this.home.transcripts.saveSession(this.session, token);
      },
      uses: (now) => {
        if (!door.open) return;
        // After a plan is approved, for example, a program leaves its planning mode by itself.
        const mode = this.driver && this.session.mode && now.mode ? { mode: now.mode } : {};
        this.set({ uses: { ...this.session.uses, ...now }, ...mode });
      },
      key: () => this.home.key(agent.id),
      say: (item) => {
        if (!door.open) return;
        this.say(item);
        if (this.shared && item.type === 'tool') this.follow(item);
      },
      focus: (focus) => {
        if (!door.open) return;
        const base = { sessionId: this.id, agentId: agent.id };
        if (focus) this.focus.push({ ...focus, ...base, at: now() });
        else this.focus.now({ ...base, idle: true });
      },
      ask: (input) => this.ask(input, door),
      writeFile: async (path, text) => {
        mustBeOpen();
        await this.write(toProjectPath(path), text);
      },
      removeFile: async (input) => {
        mustBeOpen();
        const path = toProjectPath(input);
        this.wrote.add(path);
        if (this.shared) {
          await project.history.lookBefore([path]);
          mustBeOpen();
          const isKept = await project.history.isKept(path);
          mustBeOpen();
          project.attribution.expect(path, this.actor);
          if (isKept) await this.folder.remove(path);
          else await this.throwAway(path);
        } else await this.folder.remove(path);
        this.seen.delete(path);
        if (this.shared) await project.changed([{ path, type: 'removed', kind: 'file', actor: this.actor }]);
      },
      willChange: (input) => {
        if (!door.open || !this.shared || leaves(input, null)) return;
        const path = toProjectPath(input);
        this.announced.add(path);
        this.writesItself = true;
        this.tellWriting();
        project.attribution.expect(path, this.actor);
      },
      addNote: async (draft) => {
        mustBeOpen();
        if (!this.shared) this.home.keepNote?.(this, draft);
        const open = this.shared
          ? (await project.history.list({ filter: { sessionId: this.id }, limit: 1 })).moments[0]
          : undefined;
        if (this.shared) return project.notes.add(draft, this.actor, open?.open ? open.id : undefined);
        const at = now();
        return {
          id: newId('n'),
          path: draft.path,
          symbolId: draft.symbolId ?? null,
          symbolName: null,
          kind: draft.kind ?? 'why',
          title: draft.title,
          body: draft.body ?? '',
          author: this.actor,
          createdAt: at,
          updatedAt: at,
          state: 'fresh',
          done: false,
        };
      },
      notes: () => project.notes.list(),
      graph: () => project.graph.get(),
      wantsNotes: () => settings().agents.notes,
    };
  }

  /**
   * Programs often write files themselves. What they say about a step tells whose change it is,
   * and shows it right away instead of when the folder watcher notices.
   */
  private follow(item: Tool) {
    const { attribution } = this.home.project;
    const goesOn = item.status === 'running';
    const writes = item.kind === 'edit' || item.kind === 'delete' || item.kind === 'move';
    const named = writes ? [...item.edits, ...item.places].map(({ path }) => path) : [];
    // A tool of its own can change anything, just like a command.
    if (item.kind === 'run' || item.kind === 'other') {
      if (goesOn) this.commands.add(item.id);
      else this.commands.delete(item.id);
      attribution.setRunning(this.id, this.commands.size > 0 ? this.actor : null);
    }
    if (writes) {
      if (goesOn) this.writing.set(item.id, named);
      else this.writing.delete(item.id);
      this.tellWriting();
    }
    if (item.kind === 'run' && item.status !== 'waiting') this.lastCommand = Date.now();
    for (const { path } of item.edits) {
      if (this.wrote.has(path) || this.announced.has(path) || leaves(path, null)) continue;
      if (item.status === 'failed') continue;
      this.announced.add(path);
      attribution.expect(path, this.actor);
    }
    if (item.status !== 'done' && item.status !== 'failed') return;
    if (item.kind === 'run' || item.kind === 'other') this.ranSomething = true;
    for (const { path } of [...item.edits, ...item.places]) {
      if (!this.announced.delete(path) || item.status === 'failed') continue;
      const told = this.tellProject(path)
        .catch((error) => console.error('[chats]', error))
        .finally(() => this.telling.delete(told));
      this.telling.add(told);
    }
  }

  /**
   * Only for programs that write files themselves. Every write of the others goes through here, so
   * whatever else changes while they're at it isn't theirs.
   */
  private tellWriting() {
    if (!this.writesItself) return;
    this.home.project.attribution.setWriting(this.id, this.actor, [...this.writing.values()].flat());
  }

  /** The project folder, remembering which version of each file this agent has read. */
  private watched(folder: Folder): Folder {
    const read = async (...args: Parameters<Folder['read']>) => {
      const [path] = args;
      const bytes = await folder.read(...args);
      if (bytes && bytes.length < 1_000_000) this.seen.set(path, textOf(bytes) ?? toText(bytes));
      return bytes;
    };
    return new Proxy(folder, {
      get: (target, key) => {
        if (key === 'read') return read;
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  /** The timeline has no copy of ignored and very big files, so those go to the Recycle Bin instead. */
  private async throwAway(path: ProjectPath) {
    const { project } = this.home;
    try {
      await project.trash([path]);
    } catch (error) {
      project.attribution.forget(path);
      console.error('[chats] Not removed.', error);
      throw new AppError(
        'not-removed',
        `${baseName(path)} isn't on the timeline and couldn't go to the ${system.trash}, so it stays.`,
        'The person can remove it themselves.',
      );
    }
  }
  private async write(path: ProjectPath, text: string) {
    for (let tries = 1; ; tries++) {
      try {
        return await this.writeOnce(path, text);
      } catch (error) {
        this.home.project.attribution.forget(path);
        // The person saved in that very moment. Look again, and bring both together.
        if (!(error instanceof AppError && error.code === 'changed-on-disk') || tries === 5) throw error;
      }
    }
  }
  private async writeOnce(path: ProjectPath, text: string) {
    const { project } = this.home;
    const { folder } = this;
    if (!this.shared) {
      await folder.write(path, rewrite(text, await folder.read(path)));
      return;
    }
    await project.history.lookBefore([path]);
    const bytes = await folder.read(path);
    const current = bytes ? (textOf(bytes) ?? toText(bytes)) : null;
    const seen = this.seen.get(path);
    // The invisible mark some Windows programs put at the start isn't part of the text.
    const mark = text.startsWith('\ufeff') ? '\ufeff' : '';
    const mine = text.slice(mark.length);
    let next = mine;
    if (current !== null && seen !== undefined && current !== seen) {
      // Someone changed this file since the agent read it. Keep both changes, or neither.
      const merged = merge3(seen, mine, current);
      if (!merged.ok) {
        this.seen.delete(path);
        throw new AppError(
          'changed-since-read',
          `Someone else changed ${baseName(path)} since ${this.actorName} read it.`,
          'Read the file again and make the change on the version that is there now.',
        );
      }
      next = merged.text;
    }
    project.attribution.expect(path, this.actor);
    await folder.write(path, rewrite(mark + next, bytes), bytes);
    this.seen.set(path, mine);
    this.wrote.add(path);
    this.announced.delete(path);
    await project.changed([
      { path, type: current === null ? 'added' : 'changed', kind: 'file', actor: this.actor },
    ]);
    // That was it. What happens to the file next is somebody else's.
    project.attribution.forget(path, this.actor);
  }

  // ---- asking ------------------------------------------------------------------------------

  private async ask(input: AskInput, door: { open: boolean }): Promise<string> {
    const no = input.options.find((o) => o.meaning === 'deny') ?? input.options.at(-1);
    const yes = input.options.find((o) => o.meaning === 'allow');
    if (!no) throw new AppError('bad-ask', 'That question has no answers.');
    if (!door.open || this.turn?.stopped) return no.id;
    const tool = this.items?.findLast((i): i is Tool => i.type === 'tool' && i.id === input.toolId);
    const verdict = judge(input, tool, this.root, !this.shared);
    const allowed = !verdict.question && (await this.home.allowances.has(this.session.agentId, verdict.key));
    if (yes && !mustAsk(verdict, this.home.settings().agents.ask, allowed)) return yes.id;
    // The turn may have been stopped while the saved answers were read.
    if (!door.open || this.turn?.stopped) return no.id;

    return new Promise((resolve) => {
      const { about: _about, ...shown } = input;
      const item: Ask = {
        ...shown,
        title: plainToSee(input.title),
        ...(input.detail === undefined ? {} : { detail: plainToSee(input.detail) }),
        id: newId('i'),
        at: now(),
        type: 'ask',
        risk: verdict.outside ? 'high' : input.risk,
        ...(verdict.question ? {} : { always: plainToSee(verdict.covers) }),
        ...(verdict.outside ? { outside: true } : {}),
      };
      this.asks.set(item.id, {
        item,
        settle: (optionId, dropped) => {
          this.asks.delete(item.id);
          const picked = input.options.find((o) => o.id === optionId) ?? no;
          this.say({ ...item, answer: picked.id, ...(dropped ? { dropped: true } : {}) });
          if (this.turn && this.asks.size === 0) this.set({ status: 'working' });
          if (picked.meaning === 'always' && !verdict.question) {
            void this.home.allowances.change((list) => [
              ...list.filter((a) => a.agentId !== this.session.agentId || a.key !== verdict.key),
              {
                id: newId('ok'),
                agentId: this.session.agentId,
                key: verdict.key,
                label: plainToSee(verdict.covers),
                at: now(),
              },
            ]);
            // Blueprint does the remembering, so taking it back really takes it back.
            resolve(yes?.id ?? picked.id);
            return;
          }
          resolve(picked.id);
        },
      });
      this.say(item);
      this.set({ status: 'asking' });
    });
  }
  answer(askId: string, optionId: string) {
    this.asks.get(askId)?.settle(optionId);
  }
  private dropAsks() {
    for (const { item, settle } of [...this.asks.values()]) {
      const no = item.options.find((o) => o.meaning === 'deny') ?? item.options.at(-1);
      settle(no?.id ?? '', true);
    }
  }
}

function isSettled(item: ChatItem): boolean {
  if (item.type === 'agent' || item.type === 'thought') return !item.streaming;
  if (item.type === 'tool') return item.status === 'done' || item.status === 'failed';
  return item.type !== 'plan';
}
