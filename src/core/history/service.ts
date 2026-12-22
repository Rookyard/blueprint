/**
 * The timeline: every change to the project, who made it, and the way back.
 *
 * The promise that can't break: going back never loses anyone's work. So nothing in the project is
 * overwritten or removed before its present contents are safely on disk in Blueprint's own folder,
 * every write is checked against what the person was shown, and a failure halfway puts it all back.
 */
import type {
  Actor,
  FileChange,
  FileEdit,
  FileEntry,
  FileVersion,
  GoBackPlan,
  GoBackScope,
  HistoryApi,
  HistoryFilter,
  Moment,
  MomentKind,
  ProjectPath,
  Settings,
  UndoResult,
} from '../../shared';
import { AppError, baseName, nameOfSymbol, newId, PRODUCT, pathOfSymbol } from '../../shared';
import type { Emitter } from '../emitter';
import { Pace } from '../files/pace';
import { decode, encode, textOf } from '../files/text';
import { type Folder, looksBinary, toText } from '../platform';
import type { Attribution, ChangeLog } from '../ports';
import { forRoom, tooOld } from './cleaning';
import { encodeLines, Queue, readLines } from './codec';
import { Contents } from './contents';
import { compare, describeFiles, type Touched, titleFor } from './describe';
import { matches } from './filter';
import { type ReadSymbols, replaceFunction } from './function';
import {
  type Change,
  type Entry,
  type Event,
  isBig,
  Journal,
  type Key,
  realRuns,
  type SavedMoment,
  type Side,
  sameActor,
  UNREAD,
} from './journal';
import { Log } from './log';
import { Looker } from './looker';
import { takeOut } from './merge';
import { type Op, outdated, Writer } from './writer';

export interface HistoryOptions {
  attribution?: Attribution;
  settings?: () => Settings['history'];
  /** One folder's entries, to know which new files are ignored. Without it only `.git` is. */
  entries?: (folder: ProjectPath) => Promise<FileEntry[]>;
  /** Folders that couldn't be opened when the files were last listed. */
  shut?: () => ProjectPath[];
  /** Functions in a piece of code, for going back with one function only. */
  symbols?: ReadSymbols;
  /** Which functions a change touched. Without it, this thread reads the code itself. */
  touched?: Touched;
  /** Tells the rest of the app that going back changed files, without waiting for the watcher. */
  changed?: (changes: FileChange[]) => Promise<void>;
  now?: () => number;
}

/** Hand edits to one file closer together than this are one moment. */
const SAME_EDIT = 90_000;
/** Someone who types and saves for an hour still gets places to go back to. */
const LONGEST_EDIT = 5 * 60_000;
/** Changes from outside, such as a checkout, arrive in batches. */
const SAME_BURST = 5_000;
/** Deleting or adding several files arrives as one change each. */
const SAME_ACTION = 1_500;

/** Going back that takes longer than this says how far it is, this often. */
const SLOW = 400;
const TELL_AGAIN = 150;

/** How often to try again when the disk doesn't take the timeline. */
const TRY_AGAIN = 15_000;

const you: Actor = { kind: 'you' };
const app: Actor = { kind: 'app' };

/** What going back is about to do, on disk until it's done. */
const GOING = 'timeline/v1/going';
interface Going {
  ops: Change[];
  title: string;
  more: Partial<Moment>;
}

interface Turn {
  actor: Actor;
  title: string;
  detail?: string;
  momentId?: string;
}
/** Something another program does to the project on the person's word. */
export interface CarryInput<T> {
  /** What the timeline calls it, like "Switched to branch menu". */
  title: string | ((result: T) => string);
  through: 'git';
  /** For work that throws something away: a point of its own from right before, with this title. */
  keep?: { title: string; detail?: string };
  /** The only files it can change. Left out: any of them. */
  paths?: ProjectPath[];
  /** Files it's going to write over or remove for sure. */
  atRisk?: ProjectPath[];
  evenIfAgentsWork?: boolean;
}
export interface Carried<T> {
  result: T;
  /** What it did. Null when no file is different now. */
  moment: Moment | null;
  /** The point from right before, when `keep` asked for one. */
  before: Moment | null;
}
interface Prepared {
  plan: GoBackPlan;
  ops: Op[];
  /** The whole project was meant, so any other change in the project outdates the plan too. */
  whole: boolean;
}

export class HistoryService implements HistoryApi, ChangeLog {
  private journal = new Journal();
  private contents: Contents;
  private log: Log;
  private queue = new Queue();
  private turns = new Map<string, Turn>();
  private plans = new Map<string, Prepared>();
  /** Points someone asked to go back to. They stay as they were seen, so nothing joins them. */
  private targets = new Set<string>();
  private looker: Looker;
  private now: () => number;
  private read = (key: string) => this.contents.read(key);
  private cleanings = 0;
  /** The project is being closed, so nobody waits for a long look at the disk anymore. */
  private leaving = false;
  /** Without knowing how the project was, nothing can be put on the timeline. */
  private isCaughtUp = false;
  /** The disk refused something, and the person was told. */
  private held = false;
  private trying: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private folder: Folder,
    private data: Folder,
    listFiles: () => Promise<ProjectPath[]>,
    private emitter: Emitter,
    private options: HistoryOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now());
    this.contents = new Contents(data);
    this.log = new Log(data, 'timeline/v1', this.now);
    this.looker = new Looker(folder, data, this.contents, () => this.journal, {
      files: listFiles,
      entries: options.entries,
      biggest: () => this.rules.maxFileMb * 1024 * 1024,
    });
  }
  /** One thing at a time, and only on a timeline that knows the project. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    return this.queue.run(() => {
      if (!this.isCaughtUp) throw new AppError('no-timeline', "The timeline of this project isn't open.");
      return work();
    });
  }
  private get rules(): Settings['history'] {
    return this.options.settings?.() ?? { keepDays: 90, maxSizeMb: 1000, maxFileMb: 5 };
  }

  // Opening and closing

  /** Resolves when the timeline knows the project as it is right now. */
  async start(): Promise<void> {
    await (await this.begin()).caughtUp;
  }
  /**
   * Resolves as soon as what's saved has been read. Looking at every file of a big project takes
   * longer, and goes on until `caughtUp`. Everything that adds to the timeline waits for that by
   * itself. Whoever changes files has to wait too, or there'd be no version to go back to.
   */
  async begin(): Promise<{ caughtUp: Promise<void> }> {
    let known = () => {};
    const read = new Promise<void>((resolve) => {
      known = resolve;
    });
    const caughtUp = this.queue.run(async () => {
      try {
        await this.open(known);
      } catch (error) {
        await this.log.close().catch(() => {});
        if (error instanceof AppError) throw error;
        // Going on without it would mean changes with no way back, and nobody would know.
        console.error('[timeline] could not be opened', error);
        throw new AppError(
          'no-timeline',
          `${PRODUCT.name} couldn't open the timeline of this project.`,
          'Check that the disk works and has room, then open the project again.',
        );
      }
      void this.inTurn(() => this.clean()).catch((error) => console.warn('[timeline] cleaning', error));
    });
    await Promise.race([read, caughtUp]);
    return { caughtUp };
  }
  private async open(known: () => void) {
    const events = await this.log.open();
    await Promise.all([this.contents.open(), this.looker.load()]);
    this.journal = Journal.from(events);
    this.journal.settle();
    if (this.log.damaged > 0) {
      console.warn(`[timeline] skipped ${this.log.damaged} damaged lines, everything else is there`);
    }
    known();
    const everything = await this.looker.scan(() => this.leaving);
    // Closed before everything was looked at. Next time it starts over.
    if (this.leaving) return;
    const found = this.journal.started ? await this.finishGoing(everything) : everything;
    if (this.journal.started) {
      await this.push('outside', { kind: 'outside' }, found, `Changed while ${PRODUCT.name} was closed`);
    } else {
      await this.firstDay(found);
    }
    this.isCaughtUp = true;
    await this.looker.save();
  }
  /**
   * The app was stopped while it was going back. Says so on the timeline, so it can be undone or done
   * again. Returns the changes that have nothing to do with it.
   */
  private async finishGoing(found: Change[]): Promise<Change[]> {
    const bytes = await this.data.read(GOING).catch(() => null);
    const [going] = bytes ? (readLines(bytes).values as Going[]) : [];
    if (!going) return found;
    const goals = new Map(going.ops.map(([path, , goal]) => [path, goal]));
    const isOurs = ([path, , after]: Change) => goals.has(path) && goals.get(path) === after;
    const ours = found.filter(isOurs);
    const halfway = ours.length < going.ops.length;
    const title = halfway ? 'Going back stopped halfway' : going.title;
    await this.push('went-back', you, ours, title, { ...going.more, ...(halfway ? { halfway } : {}) });
    await this.data.remove(GOING).catch(() => {});
    return found.filter((change) => !isOurs(change));
  }
  /** The project as it is right now becomes the bottom of the timeline. */
  private async firstDay(found: Change[]) {
    const tree = new Map<ProjectPath, string>();
    for (const [path, , after] of found) if (after !== null) tree.set(path, after);
    // Leaving these out would make them new files later, and going back would take them away.
    for (const path of this.looker.unread) tree.set(path, UNREAD);
    for (const folder of this.options.shut?.() ?? []) tree.set(`${folder}/`, UNREAD);
    const oldest = this.journal.entries[0]?.moment.at;
    const moment: SavedMoment = {
      ...this.blank('start', app, 'Opened the project'),
      seq: 0,
      at: oldest ?? new Date(this.now()).toISOString(),
    };
    if (this.journal.steps.length === 0) {
      const event: Event = {
        e: 'start',
        at: this.now(),
        moment: { ...moment, seq: 1 },
        tree: Object.fromEntries(tree),
      };
      this.journal.apply(event);
      await this.log.add(event);
      this.announce(moment.id, 'history:added');
      return;
    }
    // The line with the first day is damaged, but later ones aren't. Files nobody has touched since
    // must have been there from the start, so going back never takes them for new ones.
    this.journal.adopt(tree);
    const start: Event = {
      e: 'start',
      at: 0,
      moment,
      tree: this.journal.firstTree(),
    };
    const events = [start, ...this.journal.without(new Set())];
    this.journal = Journal.from(events);
    await this.log.alone(() => this.log.rewrite(events)).catch(() => {});
    await this.push(
      'outside',
      { kind: 'outside' },
      found.filter(([path, , after]) => this.journal.now(path) !== after),
    );
  }
  stop(): Promise<void> {
    this.leaving = true;
    return this.queue.run(async () => {
      for (const sessionId of [...this.turns.keys()]) await this.closeTurn(sessionId);
      await this.contents.settle().catch(() => {});
      await this.looker.save().catch(() => {});
      await this.log.close();
      if (this.trying) clearTimeout(this.trying);
      this.trying = null;
    });
  }

  /** Says so when the disk doesn't take the timeline, and when it does again. */
  private checkHeld(): void {
    const held = this.log.isWaiting || this.contents.isHolding;
    if (held !== this.held) {
      this.held = held;
      this.emitter.emit('history:held', held);
    }
    if (!held || this.trying) return;
    this.trying = setTimeout(() => {
      this.trying = null;
      void this.writeHeld();
    }, TRY_AGAIN);
    (this.trying as { unref?: () => void }).unref?.();
  }
  writeHeld(): Promise<boolean> {
    return this.queue.run(async () => {
      // Contents first: a point on the timeline without them would lead nowhere.
      await this.contents.settle().catch(() => {});
      if (!this.contents.isHolding) await this.log.settle().catch(() => {});
      this.checkHeld();
      return !this.held;
    });
  }

  // Adding to the timeline

  beginTurn(input: { sessionId: string; actor: Actor; title: string; detail?: string }): Promise<void> {
    return this.inTurn(async () => {
      await this.closeTurn(input.sessionId);
      const { actor, title, detail } = input;
      this.turns.set(input.sessionId, { actor, title: title.trim() || 'Worked on the project', detail });
    });
  }
  endTurn(sessionId: string): Promise<Moment | null> {
    return this.inTurn(() => this.closeTurn(sessionId));
  }
  private async closeTurn(sessionId: string): Promise<Moment | null> {
    const turn = this.turns.get(sessionId);
    this.turns.delete(sessionId);
    if (!turn?.momentId) return null;
    const event: Event = { e: 'close', at: this.now(), id: turn.momentId };
    this.journal.apply(event);
    await this.log.add(event);
    return this.announce(turn.momentId, 'history:updated');
  }

  record(paths: ProjectPath[], actor: Actor): Promise<Moment | null> {
    return this.inTurn(async () => {
      const files = await this.looker.filesAt(paths);
      const moment = await this.add(await this.looker.changesAt(files), actor);
      await this.lookAgain(files);
      return moment;
    });
  }
  lookBefore(paths: ProjectPath[]): Promise<void> {
    return this.queue.run(() => this.catchUp(paths));
  }
  /** Whether the timeline already has this file exactly as it is on disk. */
  knows(path: ProjectPath): Promise<boolean> {
    return this.queue.run(async () => (await this.looker.changesAt([path])).length === 0);
  }
  /** Who the timeline says changed these last, for those it has exactly as they are on disk. */
  credited(paths: ProjectPath[]): Promise<Map<ProjectPath, Actor>> {
    return this.queue.run(async () => {
      const news = new Set((await this.looker.changesAt(paths)).map(([path]) => path));
      const known = new Map<ProjectPath, Actor>();
      for (const path of paths) {
        const owner = news.has(path) ? null : (this.journal.lastStep(path)?.owner ?? null);
        const actor = owner === null ? undefined : this.journal.entry(owner)?.moment.actor;
        if (actor) known.set(path, actor);
      }
      return known;
    });
  }
  /** Whether this file, as it is on disk now, can be brought back once it's gone. */
  isKept(path: ProjectPath): Promise<boolean> {
    return this.queue.run(async () => {
      if ((await this.looker.changesAt([path])).length > 0) return false;
      const now = this.journal.now(path);
      return now !== null && !isBig(now) && this.contents.isSaved(now);
    });
  }
  /** Files that were locked when they changed get another look with the next change. */
  private async lookAgain(done: ProjectPath[]) {
    const paths = [...this.looker.unread].filter((path) => !done.includes(path));
    for (const path of paths) {
      this.looker.unread.delete(path);
      await this.add(await this.looker.changesAt([path]), this.actorFor(path));
    }
  }
  private actorFor = (path: ProjectPath): Actor =>
    this.options.attribution?.actorFor(path) ?? { kind: 'outside' };

  /** Puts changes on the timeline: into the agent's open turn, the last edit, or a moment of their own. */
  private async add(changes: Change[], actor: Actor, title?: string): Promise<Moment | null> {
    if (changes.length === 0) return null;
    const turn = actor.kind === 'agent' ? this.turns.get(actor.sessionId) : undefined;
    if (turn) {
      if (turn.momentId) return this.extend(turn.momentId, changes, false);
      const moment = await this.push('agent-turn', actor, changes, turn.title, {
        detail: turn.detail,
        open: true,
      });
      turn.momentId = moment?.id;
      return moment;
    }
    const kind = actor.kind === 'agent' ? 'agent-turn' : actor.kind === 'outside' ? 'outside' : 'edit';
    const last = title === undefined ? this.joinable(kind, actor, changes) : null;
    if (last && !(await this.wipesOut(changes))) return this.extend(last.moment.id, changes, true);
    return this.push(kind, actor, changes, title);
  }

  /** Most of a file is suddenly gone. That may be a slip, so what was there keeps its own place. */
  private async wipesOut(changes: Change[]): Promise<boolean> {
    for (const [, before, after] of changes) {
      if (!before || !after || isBig(before) || isBig(after)) continue;
      const old = (await this.read(before))?.length ?? 0;
      if (old > 200 && ((await this.read(after))?.length ?? 0) < old / 2) return true;
    }
    return false;
  }
  /** The moment these changes belong to as well, when they're one piece of work with it. */
  private joinable(kind: MomentKind, actor: Actor, changes: Change[]): Entry | null {
    const { entries, steps } = this.journal;
    for (let i = entries.length - 1; i >= 0 && i > entries.length - 12; i--) {
      const entry = entries[i] as Entry;
      const { moment } = entry;
      // Other people's changes in between are fine. A saved point or going back is not.
      if (!['edit', 'outside', 'agent-turn'].includes(moment.kind) || this.targets.has(moment.id))
        return null;
      if (moment.kind !== kind || !sameActor(moment.actor, actor) || moment.open) continue;
      if (moment.pinned || moment.label || moment.through) continue;
      // Also when the clock was set back since: that was another time.
      const quiet = Math.abs(this.now() - (steps[entry.to - 1]?.at ?? 0));
      const joins =
        this.isSameEdit(entry, changes, kind === 'outside', quiet) ||
        (quiet < SAME_BURST && completesMove(entry, changes)) ||
        (quiet < SAME_ACTION && isSameAction(entry, changes));
      if (joins) return entry;
    }
    return null;
  }
  private isSameEdit(entry: Entry, changes: Change[], burst: boolean, quiet: number): boolean {
    if (quiet > (burst ? SAME_BURST : SAME_EDIT)) return false;
    if (this.now() - Date.parse(entry.moment.at) > LONGEST_EDIT) return false;
    return changes.every(([path, before, after]) => {
      const run = entry.runs.get(path)?.at(-1);
      if (!run) return burst;
      // Nobody else in between, and never past a point worth going back to: a file that was
      // deleted keeps its last contents in view, and undoing an edit by hand is an edit too.
      const contiguous = this.journal.lastStep(path)?.owner === entry.moment.id;
      return contiguous && before !== null && after !== null && after !== run.before;
    });
  }

  private blank(kind: MomentKind, actor: Actor, title: string): SavedMoment {
    return {
      id: newId('m'),
      seq: (this.journal.entries.at(-1)?.moment.seq ?? 0) + 1,
      at: new Date(this.now()).toISOString(),
      kind,
      actor,
      title,
      sessionId: actor.kind === 'agent' ? actor.sessionId : undefined,
      pinned: false,
    };
  }
  private async push(
    kind: MomentKind,
    actor: Actor,
    changes: Change[],
    title?: string,
    more: Partial<Moment> = {},
  ): Promise<Moment | null> {
    if (changes.length === 0 && kind !== 'safety' && kind !== 'checkpoint') return null;
    const { open = false, ...rest } = more;
    const moment: SavedMoment = { ...this.blank(kind, actor, title ?? ''), ...rest };
    const event: Event = { e: 'moment', at: this.now(), moment, steps: changes, files: [] };
    if (open) event.open = true;
    this.journal.apply(event);
    const entry = this.journal.entry(moment.id) as Entry;
    const { files } = await describeFiles(entry, entry.runs.keys(), this.read, this.options.touched);
    event.files = files;
    if (title === undefined) moment.title = titleFor(files);
    this.journal.setFiles(entry, files, [], moment.title);
    const saved = await this.log.add(event);
    if (!saved && kind === 'safety') throw new Error('not saved');
    return this.announce(moment.id, 'history:added');
  }
  private async extend(id: string, changes: Change[], retitle: boolean): Promise<Moment> {
    const event: Extract<Event, { e: 'edit' }> = { e: 'edit', at: this.now(), id, steps: changes };
    this.journal.apply(event);
    const entry = this.journal.entry(id) as Entry;
    const paths = changes.map(([path]) => path);
    const { files, gone } = await describeFiles(entry, paths, this.read, this.options.touched);
    this.journal.setFiles(entry, files, gone);
    event.files = files;
    if (gone.length > 0) event.gone = gone;
    if (retitle) {
      event.title = titleFor(entry.moment.files);
      this.journal.setFiles(entry, [], [], event.title);
    }
    await this.log.add(event);
    return this.announce(id, 'history:updated');
  }
  private announce(id: string, event: 'history:added' | 'history:updated'): Moment {
    const { moment } = this.need(id);
    this.emitter.emit(event, moment);
    this.checkHeld();
    if (event === 'history:added' && ++this.cleanings % 400 === 0) {
      void this.inTurn(() => this.clean()).catch((error) => console.warn('[timeline] cleaning', error));
    }
    return moment;
  }

  // Reading the timeline

  private need(id: string): Entry {
    const entry = this.journal.entry(id);
    if (!entry) throw new AppError('no-moment', "That point isn't on the timeline anymore.");
    return entry;
  }
  async list({ filter, before, limit = 100 }: { filter?: HistoryFilter; before?: number; limit?: number }) {
    const moments: Moment[] = [];
    const { entries } = this.journal;
    for (let i = entries.length - 1; i >= 0; i--) {
      const { moment } = entries[i] as Entry;
      if (before !== undefined && moment.seq >= before) continue;
      if (!matches(moment, filter)) continue;
      if (moments.length === limit) return { moments, more: true };
      moments.push(moment);
    }
    return { moments, more: false };
  }
  async get(id: string) {
    return this.journal.entry(id)?.moment ?? null;
  }
  async fileAt(momentId: string, path: ProjectPath, side: Side, run?: number): Promise<FileVersion> {
    const entry = this.need(momentId);
    const stretch = run === undefined ? undefined : realRuns(entry, path)[run];
    const key = stretch ? stretch[side] : this.journal.at(path, this.journal.position(entry, side, path));
    if (key === null) return { text: null, exists: false, binary: false };
    const bytes = isBig(key) ? null : await this.read(key);
    if (!bytes) return { text: null, exists: true, binary: false };
    const binary = looksBinary(bytes);
    return { text: binary ? null : (textOf(bytes) ?? toText(bytes)), exists: true, binary };
  }
  async treeAt(momentId: string, side: Side) {
    const entry = this.need(momentId);
    return [...this.journal.treeAt(this.journal.position(entry, side)).keys()].sort();
  }
  async compare(earlier: string, later: string): Promise<FileEdit[]> {
    const { journal } = this;
    const [a, b] = [this.need(earlier), this.need(later)];
    const from = Math.min(a.from, b.from);
    const to = Math.max(a.to, b.to);
    // As one long moment from the first to the second, so moves are recognised as well.
    const between: Entry = { moment: b.moment, from, to, runs: new Map() };
    for (const path of new Set(journal.steps.slice(from, to).map((step) => step.path))) {
      const before = journal.at(path, journal.position(a, 'after', path));
      const after = journal.at(path, journal.position(b, 'after', path));
      if (before === after) continue;
      between.runs.set(path, [{ before, after, first: from, last: to, arrived: after }]);
    }
    const { files } = await describeFiles(between, between.runs.keys(), this.read, this.options.touched);
    return files.sort((x, y) => (x.path < y.path ? -1 : 1));
  }
  async likeNow(): Promise<string[]> {
    return this.journal.likeNow();
  }
  async storage() {
    const bytes = (await this.contents.bytes()) + this.log.bytes;
    const { entries } = this.journal;
    return { bytes, moments: entries.length, oldest: entries[0]?.moment.at ?? null };
  }

  checkpoint(label: string): Promise<Moment> {
    return this.inTurn(async () => {
      await this.catchUp();
      const name = label.trim() || 'Saved by hand';
      const moment = await this.push('checkpoint', you, [], name, { label: name, pinned: true });
      return moment as Moment;
    });
  }
  pin(id: string, pinned: boolean, label?: string): Promise<Moment> {
    return this.inTurn(async () => {
      const { moment } = this.need(id);
      const name = label === undefined ? moment.label : label.trim() || undefined;
      const event: Event = { e: 'mark', at: this.now(), id, pinned, label: name };
      this.journal.apply(event);
      await this.log.add(event);
      return this.announce(id, 'history:updated');
    });
  }

  /**
   * Lets another program change the project on the person's word, such as git switching branches.
   * Whatever is there now is on the timeline, and on the disk, before `work` starts. Saves and agents'
   * writes wait until it's over, so what's different then is what it did, and becomes one point.
   * `notKept` are files at risk that the timeline can't bring back, such as very big ones.
   */
  async carry<T>(
    input: CarryInput<T>,
    work: (given: { notKept: ProjectPath[] }) => Promise<T>,
  ): Promise<Carried<T>> {
    const { through, paths } = input;
    const { carried, changes, problem } = await this.inTurn(async () => {
      this.refuseWhileWorking({ evenIfAgentsWork: input.evenIfAgentsWork });
      let before: Moment | null = null;
      try {
        await this.catchUp(paths);
        await this.contents.settle();
        await this.log.settle();
        if (input.keep) before = await this.push('safety', app, [], input.keep.title, input.keep);
      } catch (error) {
        if (error instanceof AppError) throw error;
        console.warn('[timeline] no safety copy', error);
        throw new AppError(
          'no-safety-copy',
          "Couldn't save a copy of how things are now, so nothing was changed.",
          'Check that the disk has room, then try again.',
        );
      }
      const notKept: ProjectPath[] = [];
      for (const path of input.atRisk ?? []) {
        if ((await this.looker.stat(path)) === null) continue;
        const now = this.journal.now(path);
        if (now === null || isBig(now) || !this.contents.isSaved(now)) notKept.push(path);
      }
      const look = async () =>
        paths ? this.looker.changesAt(await this.looker.filesAt(paths)) : this.looker.scan();
      const tellable = (found: Change[]) =>
        found.map(
          ([path, old, now]): FileChange => ({
            path,
            type: now === null ? 'removed' : old === null ? 'added' : 'changed',
            kind: 'file',
            actor: you,
          }),
        );
      try {
        const result = await work({ notKept });
        const found = await look();
        const title = typeof input.title === 'string' ? input.title : input.title(result);
        const moment = await this.push('edit', you, found, title, { through });
        return { carried: { result, moment, before }, changes: tellable(found) };
      } catch (problem) {
        // Some of it may have happened. Then the timeline says so, and it can be undone.
        const found = await look().catch(() => []);
        await this.push('edit', you, found, undefined, { through });
        return { problem, changes: tellable(found) };
      }
    });
    for (const { path } of changes) this.options.attribution?.expect(path, you);
    if (changes.length > 0) await this.tell(changes);
    if (!carried) throw problem;
    return carried;
  }

  // Going back

  /** Puts everything the timeline hasn't heard about yet on it, credited as well as we can. */
  private async catchUp(paths?: ProjectPath[]) {
    const found = paths
      ? await this.looker.changesAt(await this.looker.filesAt(paths))
      : await this.looker.scan();
    const groups = new Map<string, { actor: Actor; changes: Change[] }>();
    for (const change of found) {
      const actor = this.actorFor(change[0]);
      const key = JSON.stringify(actor);
      const group = groups.get(key) ?? { actor, changes: [] };
      group.changes.push(change);
      groups.set(key, group);
    }
    for (const { actor, changes } of groups.values()) await this.add(changes, actor);
  }

  planGoBack(input: { momentId: string; side: Side; scope: GoBackScope }): Promise<GoBackPlan> {
    return this.inTurn(async () => {
      const { scope } = input;
      this.need(input.momentId);
      this.targets.add(input.momentId);
      if (scope.kind === 'symbol' && scope.symbolId.includes('#')) return this.planFunction(input, scope);
      const paths =
        scope.kind === 'symbol' ? [scope.symbolId] : scope.kind === 'files' ? scope.paths : undefined;
      await this.catchUp(paths);
      return this.plan(input, paths);
    });
  }
  /** What has to change, and what can't, for the project or these files to be as they were. */
  private async compareWith(target: GoBackPlan['target'], paths?: ProjectPath[]) {
    const { journal } = this;
    const entry = this.need(target.momentId);
    const from = journal.position(entry, target.side);
    const wanted = new Set(paths ?? journal.steps.slice(from).map((s) => s.path));
    if (paths && target.side === 'before') {
      // A file that was moved goes back to its old place.
      for (const f of entry.moment.files) if (f.from !== undefined && wanted.has(f.path)) wanted.add(f.from);
    }
    const ops: Op[] = [];
    const skipped: GoBackPlan['skipped'] = [];
    const starts = new Map<ProjectPath, number>();
    const isVisible = this.looker.visibility();
    for (const path of [...wanted].sort()) {
      const start = paths ? journal.position(entry, target.side, path) : from;
      const now = journal.now(path);
      const goal = journal.at(path, start);
      if (now === goal) continue;
      const reason = await this.whyNot(path, now, goal, isVisible);
      if (reason) {
        skipped.push({ path, reason });
        continue;
      }
      starts.set(path, start);
      ops.push({ path, now, goal });
    }
    // A file under the same name in other letters is the same place on a Windows disk.
    const leaving = new Set(ops.filter((op) => op.goal === null).map((op) => op.path.toLowerCase()));
    for (const op of ops.filter((o) => o.now === null && !leaving.has(o.path.toLowerCase()))) {
      if (!(await this.looker.stat(op.path)) || (await this.looker.hasExactName(op.path))) continue;
      skipped.push({ path: op.path, reason: 'Another file has the same name in different letters.' });
      ops.splice(ops.indexOf(op), 1);
      starts.delete(op.path);
    }
    return { ops, skipped, starts };
  }
  private async plan(
    input: { momentId: string; side: Side; scope: GoBackScope },
    paths?: ProjectPath[],
  ): Promise<GoBackPlan> {
    const target = { momentId: input.momentId, side: input.side };
    const { ops, skipped, starts } = await this.compareWith(target, paths);
    const files: GoBackPlan['files'] = [];
    const pace = new Pace();
    for (const [index, { path, now, goal }] of ops.entries()) {
      await pace.rest();
      const counts = index < 500 ? await compare(path, now, goal, this.read, false) : { plus: 0, minus: 0 };
      const action = goal === null ? 'remove' : now === null ? 'create' : 'write';
      files.push({ path, action, plus: counts.plus, minus: counts.minus });
    }
    const plan: GoBackPlan = {
      id: newId('plan'),
      target,
      scope: input.scope,
      files,
      yourLaterEdits: this.yourEdits(starts),
      skipped,
    };
    this.remember({ plan, ops, whole: !paths });
    return plan;
  }
  /** Why a file has to stay as it is. Null when it can go back. */
  private async whyNot(
    path: ProjectPath,
    now: Key,
    goal: Key,
    isVisible = this.looker.visibility(),
  ): Promise<string | null> {
    if (goal === UNREAD) return "It couldn't be read back then, so there's no copy of it.";
    if (isBig(goal)) return 'It was too big to keep a copy of.';
    if (now === UNREAD) return "It can't be read right now, so it stays as it is.";
    if (isBig(now)) return "Today's version is too big to save a copy of first, so it stays as it is.";
    if (goal !== null && !(await this.contents.read(goal)))
      return 'The saved copy of that version is damaged.';
    // On disk, but not something the project shows anymore.
    if ((await this.looker.stat(path)) && !(await isVisible(path))) {
      return "It's ignored now, so the timeline leaves it alone.";
    }
    return null;
  }
  private yourEdits(starts: ReadonlyMap<ProjectPath, number>, touches?: (moment: Moment) => boolean) {
    const edits: GoBackPlan['yourLaterEdits'] = [];
    const known = new Set<string>();
    let first = Number.POSITIVE_INFINITY;
    for (const start of starts.values()) first = Math.min(first, start);
    for (const step of this.journal.steps.slice(Number.isFinite(first) ? first : this.journal.steps.length)) {
      const start = starts.get(step.path);
      if (start === undefined || step.n < start || step.owner === null) continue;
      const moment = this.journal.entry(step.owner)?.moment;
      if (moment?.kind !== 'edit' || moment.actor.kind !== 'you') continue;
      if (touches && !touches(moment)) continue;
      const key = `${step.path}\n${moment.id}`;
      if (known.has(key)) continue;
      known.add(key);
      edits.push({ path: step.path, momentId: moment.id, at: new Date(step.at).toISOString() });
    }
    return edits.reverse();
  }
  private remember(prepared: Prepared) {
    this.plans.set(prepared.plan.id, prepared);
    for (const id of this.plans.keys()) {
      if (this.plans.size <= 20) break;
      this.plans.delete(id);
    }
  }

  private async planFunction(
    input: { momentId: string; side: Side; scope: GoBackScope },
    scope: Extract<GoBackScope, { kind: 'symbol' }>,
  ): Promise<GoBackPlan> {
    const path = pathOfSymbol(scope.symbolId);
    const refuse = (reason: string) =>
      new AppError(
        'cant-go-back',
        reason,
        'You can bring back the whole file, or open the old version beside it.',
      );
    await this.catchUp([path]);
    const entry = this.need(input.momentId);
    const start = this.journal.position(entry, input.side, path);
    const now = this.journal.now(path);
    const goal = this.journal.at(path, start);
    if (now === null) throw refuse(`${baseName(path)} isn't in the project anymore.`);
    if (goal === null) throw refuse(`${baseName(path)} didn't exist at that point.`);
    const why = await this.whyNot(path, now, goal);
    if (why) throw refuse(why);
    if (!this.options.symbols) throw refuse("Functions can't be read right now.");
    const [today, old] = await Promise.all([this.read(now), this.read(goal)]);
    const [like, then] = [today && decode(today), old && decode(old)];
    if (!like || !then) throw refuse("This file isn't code.");
    const answer = await replaceFunction(path, scope.symbolId, like.raw, then.raw, this.options.symbols);
    if (!answer.ok) throw refuse(answer.reason);
    const key = await this.contents.keep(encode(answer.text, like));
    const plan: GoBackPlan = {
      id: newId('plan'),
      target: { momentId: input.momentId, side: input.side },
      scope,
      files: [],
      yourLaterEdits: [],
      skipped: [],
    };
    const ops: Op[] = [];
    if (key !== now) {
      const { plus, minus } = await compare(path, now, key, this.read, false);
      plan.files.push({ path, action: 'write', plus, minus });
      plan.yourLaterEdits = this.yourEdits(new Map([[path, start]]), (moment) =>
        moment.files.some((f) => f.path === path && f.symbols.some((s) => s.id === scope.symbolId)),
      );
      ops.push({ path, now, goal: key });
    }
    this.remember({ plan, ops, whole: false });
    return plan;
  }

  goBack(planId: string, options: { evenIfAgentsWork?: boolean } = {}): Promise<Moment> {
    return this.untilOver(() => this.goBackNow(planId, options));
  }
  private async goBackNow(planId: string, options: { evenIfAgentsWork?: boolean }): Promise<Moment> {
    const { moment, changes } = await this.inTurn(async () => {
      const prepared = this.plans.get(planId);
      if (!prepared) throw outdated();
      this.refuseWhileWorking(options);
      this.plans.delete(planId);
      const { plan, ops, whole } = prepared;
      const target = this.need(plan.target.momentId).moment;
      if (ops.length === 0) {
        throw new AppError('nothing-to-do', 'The project is already as it was then.');
      }
      // Look at the whole disk again, so the safety moment really holds everything. Then the answer
      // the person gave is only good if it still means the same thing.
      await this.catchUp();
      const fresh = whole ? await this.stillTrue(plan, ops) : ops.every((op) => this.isNow(op));
      if (!fresh) throw outdated();
      return this.carryOut(ops, titleForGoingBack(plan, target), { target: target.id });
    });
    await this.tell(changes);
    return moment;
  }
  private isNow = (op: Op) => this.journal.now(op.path) === op.now;
  /** Works it out again from scratch and compares. */
  private async stillTrue(plan: GoBackPlan, ops: Op[]): Promise<boolean> {
    const again = await this.compareWith(plan.target);
    const say = (list: Op[]) => JSON.stringify(list.map((op) => [op.path, op.now, op.goal]));
    return say(again.ops) === say(ops);
  }
  private refuseWhileWorking(options: { evenIfAgentsWork?: boolean }) {
    const [turn] = this.turns.values();
    if (!turn || options.evenIfAgentsWork) return;
    const name = turn.actor.kind === 'agent' ? turn.actor.name : 'An agent';
    throw new AppError(
      'agent-working',
      `${name} is still working on this project.`,
      'Stop it first, or wait until it finishes.',
    );
  }

  /**
   * Changes the project. In order: every present version is on disk and readable, the safety moment
   * is on disk, and only then the first write. If one fails, everything written so far is put back.
   */
  private async carryOut(
    ops: Op[],
    title: string,
    more: Partial<Moment>,
  ): Promise<{ moment: Moment; changes: FileChange[] }> {
    const writer = new Writer(this.folder, this.contents, this.looker, this.options.attribution);
    const ready = this.countDown(ops.length);
    try {
      await writer.secure(ops, ready);
      await this.log.settle();
      await this.push('safety', app, [], 'Saved before going back');
      const steps = ops.map((op): Change => [op.path, op.now, op.goal]);
      await this.data.write(GOING, encodeLines([{ ops: steps, title, more } satisfies Going]));
    } catch (error) {
      if (error instanceof AppError) throw error;
      console.warn('[timeline] no safety copy', error);
      throw new AppError(
        'no-safety-copy',
        "Couldn't save a copy of how things are now, so nothing was changed.",
        'Check that the disk has room, then try again.',
      );
    }
    try {
      await writer.write(ops, ready);
    } catch (error) {
      // Whatever is on disk now goes on the timeline, so it keeps telling the truth.
      await this.catchUp(ops.map((op) => op.path)).catch(() => {});
      await this.data.remove(GOING).catch(() => {});
      throw error;
    }

    const changes: Change[] = ops.map((op) => [op.path, op.now, op.goal]);
    const moment = (await this.push('went-back', you, changes, title, more)) as Moment;
    await this.data.remove(GOING).catch(() => {});
    return {
      moment,
      changes: ops.map((op) => ({
        path: op.path,
        type: op.goal === null ? 'removed' : op.now === null ? 'added' : 'changed',
        kind: 'file',
        actor: you,
      })),
    };
  }
  /** Outside the queue, because the rest of the app answers by asking the timeline things. */
  private async tell(changes: FileChange[]) {
    await this.options.changed?.(changes).catch((error) => console.warn('[timeline]', error));
  }
  /** Every file is saved first and written later. Says how far that is once it isn't over in a blink. */
  private countDown(total: number): () => void {
    let steps = 0;
    let told = this.now() + SLOW;
    return () => {
      steps++;
      if (this.now() < told) return;
      told = this.now() + TELL_AGAIN;
      this.emitter.emit('history:going', { done: Math.floor(steps / 2), total });
    };
  }
  /** Whatever happens, nobody goes on saying that files are being put back. */
  private async untilOver<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } finally {
      this.emitter.emit('history:going', null);
    }
  }

  undoOnly(
    momentId: string,
    paths?: ProjectPath[],
    options: { evenIfAgentsWork?: boolean } = {},
  ): Promise<UndoResult> {
    return this.untilOver(() => this.undoOnlyNow(momentId, paths, options));
  }
  private async undoOnlyNow(
    momentId: string,
    paths: ProjectPath[] | undefined,
    options: { evenIfAgentsWork?: boolean },
  ): Promise<UndoResult> {
    const result = await this.inTurn(async () => {
      const entry = this.need(momentId);
      this.refuseWhileWorking(options);
      const { moment } = entry;
      const files = moment.files.filter((f) => !paths || paths.includes(f.path));
      await this.catchUp();
      const conflicts: Array<{ path: ProjectPath; reason: string }> = [];
      const ops: Op[] = [];
      for (const file of files) {
        const answer = await this.takeOutFile(entry, file.path, file.from);
        if ('reason' in answer) conflicts.push({ path: file.path, reason: answer.reason });
        else ops.push(...answer.ops);
      }
      if (conflicts.length === 0 && ops.length === 0) {
        conflicts.push(
          ...files.map((f) => ({ path: f.path, reason: "This change isn't in the project anymore." })),
        );
      }
      if (conflicts.length > 0 || ops.length === 0) return { ok: false as const, conflicts };
      return {
        ok: true as const,
        ...(await this.carryOut(ops, `Took out ${quoted(moment)}`, { undid: moment.id })),
      };
    });
    if (!result.ok) return result;
    await this.tell(result.changes);
    return { ok: true, moment: result.moment };
  }
  /** What one file looks like without this moment's change to it. */
  private async takeOutFile(
    entry: Entry,
    path: ProjectPath,
    from: ProjectPath | undefined,
  ): Promise<{ ops: Op[] } | { reason: string }> {
    const { journal } = this;
    const runs = realRuns(entry, path);
    if (from !== undefined) {
      // Moving back: the old name has to be free, and edits made on the way are taken out as well.
      const old = entry.runs.get(from)?.[0]?.before ?? null;
      if (journal.now(from) !== null) return { reason: `There's a new ${baseName(from)} in its old place.` };
      const [first] = runs;
      if (first) runs[0] = { ...first, before: old };
    }
    const now = journal.now(path);
    let current = now;
    for (const run of runs.reverse()) {
      if (run.before === run.after) continue;
      if (current === run.after) {
        current = run.before;
        continue;
      }
      if (current === run.before) continue;
      if ([current, run.before, run.after].some(isBig))
        return { reason: 'It was too big to keep a copy of.' };
      if (run.before === null) return { reason: 'It was added here and has been changed since.' };
      if (run.after === null) return { reason: "There's a new file with that name now." };
      if (current === null) return { reason: 'It was removed later.' };
      const [mine, after, before] = await Promise.all([
        this.read(current),
        this.read(run.after),
        this.read(run.before),
      ]);
      if (!mine || !after || !before) return { reason: 'The saved copy of that version is damaged.' };
      const [like, theirs, old] = [decode(mine), decode(after), decode(before)];
      if (!like || !theirs || !old) return { reason: "It isn't text, and it has changed since." };
      const text = takeOut(like.raw, theirs.raw, old.raw);
      if (text === null) return { reason: 'The same lines have been changed since.' };
      current = await this.contents.keep(encode(text, like));
    }
    if (from !== undefined) {
      const hidden = await this.whyNot(path, now, null);
      if (hidden) return { reason: hidden };
      return {
        ops: [
          { path: from, now: null, goal: current },
          { path, now, goal: null },
        ],
      };
    }
    if (current === now) return { ops: [] };
    const reason = await this.whyNot(path, now, current);
    return reason ? { reason } : { ops: [{ path, now, goal: current }] };
  }

  // Cleaning up

  /** Makes room as the settings say. Everything a moment that stays could need stays too. */
  private async clean(): Promise<void> {
    const { rules, journal } = this;
    const now = this.now();
    const moments = journal.entries.map((entry) => entry.moment);
    const drop = new Set(tooOld(moments, rules, now));
    const limit = rules.maxSizeMb * 1024 * 1024;
    const total = (await this.contents.bytes()) + this.log.bytes;
    if (total > limit) {
      const candidates = forRoom(moments, now).filter((id) => !drop.has(id));
      const sizeWithout = (count: number) => {
        const gone = new Set([...drop, ...candidates.slice(0, count)]);
        const events = journal.without(gone);
        return this.contents.bytesOf(Journal.from(events).needed()) + JSON.stringify(events).length;
      };
      let low = 0;
      let high = candidates.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        // A little below the limit, so this isn't needed again tomorrow.
        if (sizeWithout(middle) > limit * 0.9) low = middle + 1;
        else high = middle;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      for (const id of candidates.slice(0, low)) drop.add(id);
    }
    if (drop.size === 0 && this.log.fileCount < 16 && this.contents.looseCount < 1500) return;
    await this.log.alone(async () => {
      const events = journal.without(drop);
      const next = Journal.from(events);
      await this.contents.settle();
      await this.log.settle();
      await this.log.rewrite(events);
      this.journal = next;
      const needed = next.needed();
      for (const { ops } of this.plans.values()) {
        for (const op of ops) if (op.goal && !isBig(op.goal)) needed.add(op.goal);
      }
      await this.contents.keepOnly(needed);
    });
  }
}

const quoted = (moment: Moment) => `"${(moment.label ?? moment.title).replaceAll('"', "'")}"`;
function titleForGoingBack({ scope, target: { side } }: GoBackPlan, target: Moment): string {
  if (scope.kind === 'symbol' && scope.symbolId.includes('#')) {
    return `Brought back ${nameOfSymbol(scope.symbolId)} from ${quoted(target)}`;
  }
  if (scope.kind !== 'project') {
    const paths = scope.kind === 'files' ? scope.paths : [scope.symbolId];
    const what = paths.length === 1 ? baseName(paths[0] ?? '') : `${paths.length} files`;
    return `Brought back ${what} from ${quoted(target)}`;
  }
  if (side === 'after') return `Went back to ${quoted(target)}`;
  if (target.kind !== 'went-back') return `Went back to before ${quoted(target)}`;
  return target.undid ? 'Put back what was taken out' : 'Undid going back';
}

/** A file that left and one that arrived with the same contents are one move, in either order. */
function completesMove(entry: Entry, changes: Change[]): boolean {
  // The same file coming and going is no move, and its contents have to stay in reach.
  if (changes.some(([path]) => entry.runs.has(path))) return false;
  const left = new Set<Key>();
  const arrived = new Set<Key>();
  for (const runs of entry.runs.values()) {
    const [first] = runs;
    const last = runs.at(-1);
    if (last?.after === null) left.add(first?.before ?? null);
    else if (first?.before === null) arrived.add(first.arrived);
  }
  return changes.some(([, before, after]) =>
    before === null ? after !== null && left.has(after) : after === null && arrived.has(before),
  );
}
/** Several files deleted, or several added, one right after the other. */
function isSameAction(entry: Entry, changes: Change[]): boolean {
  const all = (test: (before: Key, after: Key) => boolean) =>
    changes.every(([path, before, after]) => !entry.runs.has(path) && test(before, after)) &&
    [...entry.runs.values()].every((runs) => test(runs[0]?.before ?? null, runs.at(-1)?.after ?? null));
  return all((_, after) => after === null) || all((before) => before === null);
}
