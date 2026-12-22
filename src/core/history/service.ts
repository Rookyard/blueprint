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
import { AppError, baseName, folderOf, joinPath, newId, PRODUCT, pathOfSymbol } from '../../shared';
import type { Emitter } from '../emitter';
import { type Folder, looksBinary, sha256, toBytes, toText } from '../platform';
import type { Attribution, ChangeLog } from '../ports';
import { forRoom, tooOld } from './cleaning';
import { each, encodeLines, Queue, readLines } from './codec';
import { Contents } from './contents';
import { compare, describeFiles, titleFor } from './describe';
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
} from './journal';
import { Log } from './log';
import { takeOut } from './merge';

export interface HistoryOptions {
  attribution?: Attribution;
  settings?: () => Settings['history'];
  /** One folder's entries, to know which new files are ignored. Without it only `.git` is. */
  entries?: (folder: ProjectPath) => Promise<FileEntry[]>;
  /** Functions in a piece of code, for going back with one function only. */
  symbols?: ReadSymbols;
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

const you: Actor = { kind: 'you' };
const app: Actor = { kind: 'app' };

interface Turn {
  actor: Actor;
  title: string;
  detail?: string;
  momentId?: string;
}
interface Seen {
  size: number;
  at: number;
  key: string;
}
/** One file to be changed by going back. The goal's contents are already kept. */
interface Op {
  path: ProjectPath;
  now: Key;
  goal: Key;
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
  private seen = new Map<ProjectPath, Seen>();
  /** Couldn't be read when they changed, so they're looked at again with the next change. */
  private retry = new Map<ProjectPath, Actor>();
  private now: () => number;
  private read = (key: string) => this.contents.read(key);
  private cleanings = 0;

  constructor(
    private folder: Folder,
    private data: Folder,
    private listFiles: () => Promise<ProjectPath[]>,
    private emitter: Emitter,
    private options: HistoryOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now());
    this.contents = new Contents(data);
    this.log = new Log(data, 'timeline/v1', this.now);
  }
  private get rules(): Settings['history'] {
    return this.options.settings?.() ?? { keepDays: 90, maxSizeMb: 1000, maxFileMb: 5 };
  }

  // Opening and closing

  start(): Promise<void> {
    return this.queue.run(async () => {
      const events = await this.log.open();
      await Promise.all([this.contents.open(), this.loadSeen()]);
      this.journal = Journal.from(events);
      this.journal.settle();
      if (this.log.damaged > 0) {
        console.warn(`[timeline] skipped ${this.log.damaged} damaged lines, everything else is there`);
      }
      const found = await this.scan();
      if (this.journal.started) {
        await this.push('outside', { kind: 'outside' }, found, `Changed while ${PRODUCT.name} was closed`);
      } else {
        await this.firstDay(found);
      }
      await this.saveSeen();
      void this.queue.run(() => this.clean()).catch((error) => console.warn('[timeline] cleaning', error));
    });
  }
  /** The project as it is right now becomes the bottom of the timeline. */
  private async firstDay(found: Change[]) {
    const tree = new Map<ProjectPath, string>();
    for (const [path, , after] of found) if (after !== null) tree.set(path, after);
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
      tree: Object.fromEntries(this.journal.base),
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
    return this.queue.run(async () => {
      for (const sessionId of [...this.turns.keys()]) await this.closeTurn(sessionId);
      await this.contents.settle().catch(() => {});
      await this.saveSeen().catch(() => {});
      await this.log.close();
    });
  }

  // Looking at the project

  /**
   * Compares every file with what the timeline last knew. Size and time first: only files that may
   * have changed are read. New contents are kept before anything is returned.
   */
  private async scan(): Promise<Change[]> {
    const paths = (await this.listFiles()).filter(allowed);
    const packer = this.contents.packer();
    const found: Change[] = [];
    await each(paths, 24, async (path) => {
      const change = await this.look(path, (key, bytes) => packer.add(key, bytes));
      if (change) found.push(change);
    });
    await packer.finish();
    const visible = new Set(paths);
    const missing = [...this.journal.tree.keys()].filter((path) => !visible.has(path));
    await each(missing, 24, async (path) => {
      // Still there but ignored or hidden now: it isn't ours to follow anymore, and it isn't gone.
      const stat = await this.stat(path);
      if (stat === null || stat?.kind === 'folder') found.push([path, this.journal.now(path), null]);
    });
    return found.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }
  /** `undefined` when it can't be told right now. */
  private async stat(path: ProjectPath) {
    try {
      return await this.folder.stat(path);
    } catch {
      return undefined;
    }
  }
  private isBigFile = (size: number) => size > this.rules.maxFileMb * 1024 * 1024;

  /** Null when the file is as the timeline knows it, or can't be read right now. */
  private async look(
    path: ProjectPath,
    keep: (key: string, bytes: Uint8Array) => Promise<unknown>,
  ): Promise<Change | null> {
    const before = this.journal.now(path);
    try {
      const stat = await this.folder.stat(path);
      if (stat && stat.kind === 'file') {
        const seen = this.seen.get(path);
        const same = seen && seen.size === stat.size && seen.at === stat.modifiedAt;
        if (same && seen.key === before && (isBig(before) || this.contents.has(seen.key))) return null;
        if (this.isBigFile(stat.size)) {
          const key = `!${stat.size}:${stat.modifiedAt}`;
          this.seen.set(path, { size: stat.size, at: stat.modifiedAt, key });
          return key === before ? null : [path, before, key];
        }
        const bytes = await this.folder.read(path);
        if (bytes) {
          const key = await sha256(bytes);
          if (!this.contents.has(key)) await keep(key, bytes);
          // A file written in the last moment could change again without its time moving.
          const settled = Date.now() - stat.modifiedAt > 2000 && bytes.length === stat.size;
          this.seen.set(path, { size: stat.size, at: settled ? stat.modifiedAt : -1, key });
          return key === before ? null : [path, before, key];
        }
      }
      this.seen.delete(path);
      return before === null ? null : [path, before, null];
    } catch {
      // Locked or not allowed. Not knowing is not the same as gone.
      this.retry.set(path, this.actorFor(path));
      return null;
    }
  }
  private actorFor = (path: ProjectPath): Actor =>
    this.options.attribution?.actorFor(path) ?? { kind: 'outside' };

  /** Asks whether a file on disk is one the project shows. Remembers folders while it's in use. */
  private visibility() {
    const { entries } = this.options;
    const folders = new Map<ProjectPath, Promise<FileEntry[]>>();
    return async (path: ProjectPath): Promise<boolean> => {
      if (!entries) return true;
      const parts = path.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const at = parts.slice(0, i).join('/');
        const folder = folderOf(at);
        const list = folders.get(folder) ?? entries(folder);
        folders.set(folder, list);
        const entry = (await list).find((e) => e.path === at);
        if (!entry || entry.ignored) return false;
      }
      return true;
    };
  }
  /** The files behind these paths: folders opened up, ignored and hidden ones left out. */
  private async filesAt(paths: Iterable<ProjectPath>): Promise<ProjectPath[]> {
    const files = new Set<ProjectPath>();
    const isVisible = this.visibility();
    const walk = async (folder: ProjectPath): Promise<void> => {
      for (const { name, kind, isLink } of await this.folder.list(folder)) {
        const path = joinPath(folder, name);
        if (!allowed(path)) continue;
        if (kind === 'file') files.add(path);
        else if (!isLink) await walk(path);
      }
    };
    for (const path of new Set(paths)) {
      if (!allowed(path)) continue;
      if (this.journal.tree.has(path)) {
        files.add(path);
        continue;
      }
      const stat = await this.stat(path);
      if (stat?.kind === 'file') {
        files.add(path);
        continue;
      }
      for (const known of this.journal.tree.keys()) if (known.startsWith(`${path}/`)) files.add(known);
      if (stat) await walk(path);
    }
    const result: ProjectPath[] = [];
    for (const path of files) {
      if (this.journal.tree.has(path) || (await isVisible(path))) result.push(path);
    }
    return this.withoutTwins(result);
  }
  /**
   * On Windows `Cart.ts` and `cart.ts` are the same file. After a rename that only changes letter
   * case both names seem to exist, and going back could then delete the one real file.
   */
  private async withoutTwins(paths: ProjectPath[]): Promise<ProjectPath[]> {
    const fresh = paths.filter((path) => !this.journal.tree.has(path));
    if (fresh.length === 0) return paths;
    const lower = new Map<string, ProjectPath>();
    for (const path of this.journal.tree.keys()) lower.set(path.toLowerCase(), path);
    const all = new Set(paths);
    for (const path of fresh) {
      const twin = lower.get(path.toLowerCase());
      if (twin && twin !== path) all.add(twin);
    }
    return [...all];
  }
  /** Whether a file has exactly this name, letter case included. */
  private async hasExactName(path: ProjectPath): Promise<boolean> {
    const parts = path.split('/');
    for (let i = 0; i < parts.length; i++) {
      const items = await this.folder.list(parts.slice(0, i).join('/'));
      if (!items.some((item) => item.name === parts[i])) return false;
    }
    return true;
  }

  /** What changed on disk at these paths. New contents are kept. */
  private async changesAt(paths: ProjectPath[]): Promise<Change[]> {
    const changes: Change[] = [];
    const packer = this.contents.packer();
    const many = paths.length > 12;
    await each(paths, 12, async (path) => {
      const change = await this.look(path, (key, bytes) =>
        many ? packer.add(key, bytes) : this.contents.keep(bytes),
      );
      if (change) changes.push(change);
    });
    await packer.finish();
    return this.withoutTwinNames(changes, paths);
  }
  /** Of two names that differ only in letter case, keeps what the disk really has. */
  private async withoutTwinNames(changes: Change[], paths: ProjectPath[]): Promise<Change[]> {
    const known = new Map<string, ProjectPath>();
    for (const path of paths) if (this.journal.tree.has(path)) known.set(path.toLowerCase(), path);
    const wrong = new Set<ProjectPath>();
    const gone: Change[] = [];
    for (const [path, before] of changes) {
      const twin = before === null ? known.get(path.toLowerCase()) : undefined;
      if (twin === undefined || twin === path) continue;
      if (!(await this.hasExactName(path))) wrong.add(path);
      else if (!changes.some((c) => c[0] === twin) && !(await this.hasExactName(twin))) {
        gone.push([twin, this.journal.now(twin), null]);
      }
    }
    for (const path of [...wrong, ...gone.map((c) => c[0])]) this.seen.delete(path);
    const order = new Map(paths.map((path, index) => [path, index]));
    return [...changes.filter((c) => !wrong.has(c[0])), ...gone].sort(
      (x, y) => (order.get(x[0]) ?? 0) - (order.get(y[0]) ?? 0),
    );
  }

  private async loadSeen() {
    this.seen.clear();
    const bytes = await this.data.read('timeline/v1/seen').catch(() => null);
    const list = bytes ? (readLines(bytes).values[0] as Array<[string, number, number, string]>) : undefined;
    for (const [path, size, at, key] of list ?? []) this.seen.set(path, { size, at, key });
  }
  private async saveSeen() {
    const list = [...this.seen].map(([path, { size, at, key }]) => [path, size, at, key]);
    await this.data.write('timeline/v1/seen', encodeLines([list])).catch(() => {});
  }

  // Adding to the timeline

  beginTurn(input: { sessionId: string; actor: Actor; title: string; detail?: string }): Promise<void> {
    return this.queue.run(async () => {
      await this.closeTurn(input.sessionId);
      const { actor, title, detail } = input;
      this.turns.set(input.sessionId, { actor, title: title.trim() || 'Worked on the project', detail });
    });
  }
  endTurn(sessionId: string): Promise<Moment | null> {
    return this.queue.run(() => this.closeTurn(sessionId));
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
    return this.queue.run(async () => {
      const again = [...this.retry];
      this.retry.clear();
      const files = await this.filesAt(paths);
      const moment = await this.add(await this.changesAt(files), actor);
      for (const [path, who] of again) {
        if (!files.includes(path)) await this.add(await this.changesAt([path]), who);
      }
      return moment;
    });
  }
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
    if (last) return this.extend(last.moment.id, changes, true);
    return this.push(kind, actor, changes, title);
  }

  /** The moment these changes belong to as well, when they're one piece of work with it. */
  private joinable(kind: MomentKind, actor: Actor, changes: Change[]): Entry | null {
    const { entries, steps } = this.journal;
    for (let i = entries.length - 1; i >= 0 && i > entries.length - 12; i--) {
      const entry = entries[i] as Entry;
      const { moment } = entry;
      // Other people's changes in between are fine. A saved point or going back is not.
      if (!['edit', 'outside', 'agent-turn'].includes(moment.kind)) return null;
      if (moment.kind !== kind || !sameActor(moment.actor, actor) || moment.open) continue;
      if (moment.pinned || moment.label) continue;
      const quiet = this.now() - (steps[entry.to - 1]?.at ?? 0);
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
    const { files } = await describeFiles(entry, entry.runs.keys(), this.read);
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
    const { files, gone } = await describeFiles(entry, paths, this.read);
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
    if (event === 'history:added' && ++this.cleanings % 400 === 0) {
      void this.queue.run(() => this.clean()).catch((error) => console.warn('[timeline] cleaning', error));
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
    return { text: binary ? null : toText(bytes), exists: true, binary };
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
    const { files } = await describeFiles(between, between.runs.keys(), this.read);
    return files.sort((x, y) => (x.path < y.path ? -1 : 1));
  }
  async storage() {
    const bytes = (await this.contents.bytes()) + this.log.bytes;
    const { entries } = this.journal;
    return { bytes, moments: entries.length, oldest: entries[0]?.moment.at ?? null };
  }

  checkpoint(label: string): Promise<Moment> {
    return this.queue.run(async () => {
      await this.catchUp();
      const name = label.trim() || 'Saved by hand';
      const moment = await this.push('checkpoint', you, [], name, { label: name, pinned: true });
      return moment as Moment;
    });
  }
  pin(id: string, pinned: boolean, label?: string): Promise<Moment> {
    return this.queue.run(async () => {
      const { moment } = this.need(id);
      const name = label === undefined ? moment.label : label.trim() || undefined;
      const event: Event = { e: 'mark', at: this.now(), id, pinned, label: name };
      this.journal.apply(event);
      await this.log.add(event);
      return this.announce(id, 'history:updated');
    });
  }

  // Going back

  /** Puts everything the timeline hasn't heard about yet on it, credited as well as we can. */
  private async catchUp(paths?: ProjectPath[]) {
    const found = paths ? await this.changesAt(await this.filesAt(paths)) : await this.scan();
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
    return this.queue.run(async () => {
      const { scope } = input;
      this.need(input.momentId);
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
    const isVisible = this.visibility();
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
      if (!(await this.stat(op.path)) || (await this.hasExactName(op.path))) continue;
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
    for (const [index, { path, now, goal }] of ops.entries()) {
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
    isVisible = this.visibility(),
  ): Promise<string | null> {
    if (isBig(goal)) return 'It was too big to keep a copy of.';
    if (isBig(now)) return "Today's version is too big to save a copy of first, so it stays as it is.";
    if (goal !== null && !(await this.contents.read(goal)))
      return 'The saved copy of that version is damaged.';
    // On disk, but not something the project shows anymore.
    if ((await this.stat(path)) && !(await isVisible(path))) {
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
    if (!today || !old || looksBinary(today) || looksBinary(old)) throw refuse("This file isn't code.");
    const answer = await replaceFunction(
      path,
      scope.symbolId,
      toText(today),
      toText(old),
      this.options.symbols,
    );
    if (!answer.ok) throw refuse(answer.reason);
    const key = await this.contents.keep(toBytes(answer.text));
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

  async goBack(planId: string, options: { evenIfAgentsWork?: boolean } = {}): Promise<Moment> {
    const { moment, changes } = await this.queue.run(async () => {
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
      const what = target.label ?? target.title;
      const title =
        plan.scope.kind === 'symbol'
          ? `Brought back ${plan.scope.symbolId.split(/[#.]/).pop()} from "${what}"`
          : plan.scope.kind === 'files'
            ? `Brought back ${plan.scope.paths.length === 1 ? baseName(plan.scope.paths[0] ?? '') : `${plan.scope.paths.length} files`} from "${what}"`
            : `Went back to ${plan.target.side === 'before' ? 'before ' : ''}"${what}"`;
      return this.carryOut(ops, title, { target: target.id });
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
    const goals = new Map<string, Uint8Array>();
    try {
      await each(ops, 8, async (op) => {
        const disk = await this.readExactly(op);
        if ((disk ? await sha256(disk) : null) !== op.now) throw outdated();
        if (disk && op.now) await this.contents.secure(op.now, disk);
        if (op.goal === null) return;
        const bytes = await this.contents.read(op.goal);
        if (!bytes) {
          throw new AppError(
            'copy-damaged',
            `The saved copy of ${baseName(op.path)} is damaged, so nothing was changed.`,
          );
        }
        await this.contents.secure(op.goal, bytes);
        if (ops.length <= 200) goals.set(op.goal, bytes);
      });
      await this.contents.settle();
      await this.log.settle();
      await this.push('safety', app, [], 'Saved before going back');
    } catch (error) {
      if (error instanceof AppError) throw error;
      console.warn('[timeline] no safety copy', error);
      throw new AppError(
        'no-safety-copy',
        "Couldn't save a copy of how things are now, so nothing was changed.",
        'Check that the disk has room, then try again.',
      );
    }

    const done: Op[] = [];
    const write = async (path: ProjectPath, key: Key) => {
      this.options.attribution?.expect(path, you);
      this.seen.delete(path);
      if (key === null) return this.folder.remove(path);
      const bytes = goals.get(key) ?? (await this.contents.read(key));
      if (!bytes) throw new Error(`No contents for ${path}`);
      await this.makeWay(path);
      await this.folder.write(path, bytes);
    };
    try {
      for (const group of inSafeOrder(ops)) {
        await each(group, 8, async (op) => {
          const disk = await this.readExactly(op);
          if ((disk ? await sha256(disk) : null) !== op.now) throw outdated();
          done.push(op);
          await write(op.path, op.goal);
        });
      }
    } catch (error) {
      console.warn('[timeline] going back stopped, putting everything back', error);
      const stuck: ProjectPath[] = [];
      for (const op of done.reverse()) {
        try {
          const disk = await this.readExactly(op);
          const key = disk ? await sha256(disk) : null;
          if (key === op.now) continue;
          // Somebody else wrote here in the meantime. Theirs is newer than ours, so it stays.
          if (key !== op.goal && key !== null) continue;
          await write(op.path, op.now);
        } catch {
          stuck.push(op.path);
        }
      }
      await this.catchUp(ops.map((op) => op.path)).catch(() => {});
      if (stuck.length > 0) {
        const names = stuck.slice(0, 3).map(baseName).join(', ');
        throw new AppError(
          'stopped-halfway',
          `Going back stopped halfway, and ${names}${stuck.length > 3 ? ` and ${stuck.length - 3} more` : ''} couldn't be put back.`,
          'Nothing is lost: go back to "Saved before going back", at the top of the timeline.',
        );
      }
      if (error instanceof AppError && error.code === 'plan-outdated') throw error;
      throw new AppError(
        'write-failed',
        "Windows wouldn't let one of the files be changed, so everything was put back as it was.",
        'Close programs that may be using the files, then try again.',
      );
    }

    const changes: Change[] = ops.map((op) => [op.path, op.now, op.goal]);
    const moment = (await this.push('went-back', you, changes, title, more)) as Moment;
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
  /** What's at a path under exactly that name. A new name for the same file isn't taken yet. */
  private async readExactly(op: Op): Promise<Uint8Array | null> {
    const bytes = await this.folder.read(op.path);
    return bytes && op.now === null && !(await this.hasExactName(op.path)) ? null : bytes;
  }
  /** An empty folder can sit where a file has to go. One with anything in it is never touched. */
  private async makeWay(path: ProjectPath) {
    const stat = await this.folder.stat(path);
    if (stat?.kind !== 'folder') return;
    const isEmpty = async (folder: ProjectPath): Promise<boolean> => {
      for (const item of await this.folder.list(folder)) {
        if (item.kind === 'file' || item.isLink || !(await isEmpty(joinPath(folder, item.name))))
          return false;
      }
      return true;
    };
    if (!(await isEmpty(path))) throw new Error(`There's a folder with files at ${path}`);
    await this.folder.remove(path);
  }
  /** Outside the queue, because the rest of the app answers by asking the timeline things. */
  private async tell(changes: FileChange[]) {
    await this.options.changed?.(changes).catch((error) => console.warn('[timeline]', error));
  }

  async undoOnly(
    momentId: string,
    paths?: ProjectPath[],
    options: { evenIfAgentsWork?: boolean } = {},
  ): Promise<UndoResult> {
    const result = await this.queue.run(async () => {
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
      const what = moment.label ?? moment.title;
      return { ok: true as const, ...(await this.carryOut(ops, `Took out "${what}"`, { undid: moment.id })) };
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
      if ([mine, after, before].some(looksBinary))
        return { reason: "It isn't text, and it has changed since." };
      const text = takeOut(toText(mine), toText(after), toText(before));
      if (text === null) return { reason: 'The same lines have been changed since.' };
      current = await this.contents.keep(toBytes(text));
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

const outdated = () =>
  new AppError('plan-outdated', 'The project changed since you looked.', 'Look again and confirm.');

/** Whatever the settings say, the project's own git folder is never followed or touched. */
const allowed = (path: ProjectPath) => path !== '' && !path.toLowerCase().split('/').includes('.git');

/**
 * Files that would be in the way of others go first: `Cart.ts` before `cart.ts`, a file before the
 * folder that takes its name. Then everything that's written, and the other removals last, so there's
 * never less on disk than there has to be.
 */
function inSafeOrder(ops: Op[]): Op[][] {
  const written = ops.filter((op) => op.goal !== null);
  const names = new Set<string>();
  for (const { path } of written) {
    const parts = path.toLowerCase().split('/');
    for (let i = 1; i <= parts.length; i++) names.add(parts.slice(0, i).join('/'));
  }
  const files = new Set(written.map((op) => op.path.toLowerCase()));
  const inTheWay = (op: Op) => {
    const path = op.path.toLowerCase();
    if (names.has(path)) return true;
    const parts = path.split('/');
    return parts.some((_, i) => i > 0 && files.has(parts.slice(0, i).join('/')));
  };
  const removed = ops.filter((op) => op.goal === null);
  return [removed.filter(inTheWay), written, removed.filter((op) => !inTheWay(op))];
}

/** A file that left and one that arrived with the same contents are one move, in either order. */
function completesMove(entry: Entry, changes: Change[]): boolean {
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
