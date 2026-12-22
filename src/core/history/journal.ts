/**
 * What the timeline knows, in memory: one list of steps in the order they happened, and the moments
 * that own them. A step is one file going from one content to another. "The project at a moment" is
 * the first day's files with every step up to a position applied, so nothing is copied per moment.
 *
 * Everything here is made by applying events, and the log on disk holds exactly those events. That
 * makes reading the log back, folding it and testing it the same thing.
 */
import type { Actor, FileEdit, Moment, ProjectPath } from '../../shared';

/** sha-256 of the contents, or `!size:time` for a file too big to keep. Null when there's no file. */
export type Key = string | null;
export const isBig = (key: Key): boolean => key?.startsWith('!') ?? false;
/** It was there on the first day, but another program kept it shut. No copy, like a file too big to keep. */
export const UNREAD = '!unread';
export const shown = (key: Key): string | null => (key && !isBig(key) ? key : null);

export type Change = [path: ProjectPath, before: Key, after: Key];
export interface Step {
  n: number;
  at: number;
  path: ProjectPath;
  before: Key;
  after: Key;
  /** Null once the moment it belonged to was cleaned up. */
  owner: string | null;
}
/** A stretch of steps on one file with nobody else's change in between. */
export interface Run {
  before: Key;
  after: Key;
  first: number;
  last: number;
  /** What the first step left behind, to recognise a moved file. */
  arrived: Key;
}
export type SavedMoment = Omit<Moment, 'files' | 'open'>;
export type Event =
  | { e: 'start'; at: number; moment: SavedMoment; tree: Record<ProjectPath, string> }
  | { e: 'moment'; at: number; moment: SavedMoment; steps: Change[]; files: FileEdit[]; open?: boolean }
  | {
      e: 'edit';
      at: number;
      /** Null for steps whose moment was cleaned up. */
      id: string | null;
      steps: Change[];
      /** The files of the moment that changed with this, by path. */
      files?: FileEdit[];
      gone?: ProjectPath[];
      title?: string;
    }
  | { e: 'close'; at: number; id: string }
  /** The moment ends here, even though its last step was earlier. */
  | { e: 'to'; at: number; id: string }
  | { e: 'mark'; at: number; id: string; pinned: boolean; label?: string };

export interface Entry {
  moment: Moment;
  /** Positions in the list of steps: before the first of this moment, after its last. */
  from: number;
  to: number;
  runs: Map<ProjectPath, Run[]>;
}
export type Side = 'before' | 'after';

/** What a moment really did to a file. Empty for one it made and removed again, or put back. */
export function realRuns(entry: Entry, path: ProjectPath): Run[] {
  const runs = (entry.runs.get(path) ?? []).filter((run) => run.before !== run.after);
  return runs[0]?.before === null && runs.at(-1)?.after === null ? [] : runs;
}

export class Journal {
  started = false;
  /** The files as they were on the first day. */
  readonly base = new Map<ProjectPath, string>();
  /** The files as they are now. */
  readonly tree = new Map<ProjectPath, string>();
  /**
   * Folders nobody could look into on the first day, with a `/` at the end. Whatever turns up in there
   * may have been there all along, so it never counts as new, and going back leaves it alone.
   */
  private shut: string[] = [];
  readonly steps: Step[] = [];
  readonly entries: Entry[] = [];
  private byId = new Map<string, Entry>();
  private byPath = new Map<ProjectPath, Step[]>();

  entry(id: string): Entry | undefined {
    return this.byId.get(id);
  }
  /** Who changed this file last. */
  lastStep(path: ProjectPath): Step | undefined {
    return this.byPath.get(path)?.at(-1);
  }
  now(path: ProjectPath): Key {
    return this.tree.get(path) ?? (this.byPath.has(path) ? null : this.first(path));
  }
  /** One file on the first day. */
  private first(path: ProjectPath): Key {
    return this.base.get(path) ?? (this.shut.some((folder) => path.startsWith(folder)) ? UNREAD : null);
  }

  /** One file at a position in the list of steps. */
  at(path: ProjectPath, position: number): Key {
    const steps = this.byPath.get(path);
    if (!steps) return this.first(path);
    let low = 0;
    let high = steps.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((steps[middle] as Step).n < position) low = middle + 1;
      else high = middle;
    }
    return low === 0 ? this.first(path) : (steps[low - 1] as Step).after;
  }
  treeAt(position: number): Map<ProjectPath, string> {
    const tree = new Map(this.base);
    for (let i = 0; i < position; i++) {
      const { path, after } = this.steps[i] as Step;
      if (after === null) tree.delete(path);
      else tree.set(path, after);
    }
    return tree;
  }
  /**
   * Where to look for one file on one side of a moment. For a file the moment changed that's right
   * around its own changes, so somebody else's work in the middle is never counted as its own.
   */
  position(entry: Entry, side: Side, path?: ProjectPath): number {
    const runs = path === undefined ? [] : realRuns(entry, path);
    const first = runs[0];
    const last = runs.at(-1);
    if (first && last) return side === 'before' ? first.first : last.last + 1;
    return side === 'before' ? entry.from : entry.to;
  }

  /** The moments after which every file was exactly as it is now. */
  likeNow(): string[] {
    const ends = new Map<number, string[]>();
    for (const { moment, to } of this.entries) ends.set(to, [...(ends.get(to) ?? []), moment.id]);
    const different = new Set<ProjectPath>();
    const same: string[] = [];
    // Back through time, one step undone after the other.
    for (let position = this.steps.length; position >= 0; position--) {
      if (different.size === 0) same.push(...(ends.get(position) ?? []));
      const step = this.steps[position - 1];
      if (!step) break;
      if (step.before === this.now(step.path)) different.delete(step.path);
      else different.add(step.path);
    }
    return same;
  }

  apply(event: Event): void {
    if (event.e === 'start') {
      this.start(event);
      return;
    }
    if (event.e === 'moment') {
      if (this.byId.has(event.moment.id)) return;
      const entry = this.add(event.moment, event.files, event.open ?? false);
      this.step(entry, event.moment.id, event.steps, event.at);
      return;
    }
    const entry = event.id === null ? undefined : this.byId.get(event.id);
    if (event.e === 'edit') {
      this.step(entry, entry ? event.id : null, event.steps, event.at);
      if (entry) this.setFiles(entry, event.files ?? [], event.gone ?? [], event.title);
      return;
    }
    if (!entry) return;
    if (event.e === 'to') entry.to = this.steps.length;
    else if (event.e === 'close') entry.moment = { ...entry.moment, open: false };
    else entry.moment = { ...entry.moment, pinned: event.pinned, label: event.label };
  }
  private start(event: Extract<Event, { e: 'start' }>) {
    if (!this.started && this.steps.length === 0) {
      for (const [path, key] of Object.entries(event.tree)) {
        if (this.isShut(path)) continue;
        this.base.set(path, key);
        this.tree.set(path, key);
      }
      this.started = true;
      this.add(event.moment, [], false);
      return;
    }
    // Two copies of the app opened a new project at the same time. The first one's day counts.
    const files = Object.keys(event.tree).filter((path) => !this.isShut(path));
    const paths = new Set([...files, ...this.tree.keys()]);
    this.step(
      undefined,
      null,
      [...paths].map((path) => [path, this.now(path), event.tree[path] ?? null]),
      event.at,
    );
  }
  private add(moment: SavedMoment, files: FileEdit[], open: boolean): Entry {
    const last = this.entries.at(-1)?.moment.seq ?? 0;
    const entry: Entry = {
      moment: { ...moment, seq: Math.max(moment.seq, last + 1), files, open },
      from: this.steps.length,
      to: this.steps.length,
      runs: new Map(),
    };
    this.entries.push(entry);
    this.byId.set(moment.id, entry);
    return entry;
  }
  private step(entry: Entry | undefined, owner: string | null, changes: Change[], at: number) {
    for (const [path, before, after] of changes) {
      const now = this.now(path);
      if (after === now) continue;
      if (before !== now) {
        // A damaged line, or a second copy of the app: the change that led here is missing.
        if (!this.started && !this.byPath.has(path)) {
          if (before !== null) this.base.set(path, before);
        } else {
          this.push({ n: this.steps.length, at, path, before: now, after: before, owner: null });
        }
      }
      const last = this.lastStep(path);
      const n = this.steps.length;
      this.push({ n, at, path, before, after, owner });
      if (!entry) continue;
      entry.to = n + 1;
      const runs = entry.runs.get(path) ?? [];
      const run = runs.at(-1);
      if (run && last?.owner === owner) {
        run.after = after;
        run.last = n;
      } else {
        runs.push({ before, after, first: n, last: n, arrived: after });
        entry.runs.set(path, runs);
      }
    }
  }
  private push(step: Step) {
    this.steps.push(step);
    const list = this.byPath.get(step.path);
    if (list) list.push(step);
    else this.byPath.set(step.path, [step]);
    if (step.after === null) this.tree.delete(step.path);
    else this.tree.set(step.path, step.after);
  }
  /** The first day, as it's written down. */
  firstTree(): Record<ProjectPath, string> {
    return Object.fromEntries([...this.base, ...this.shut.map((folder) => [folder, UNREAD] as const)]);
  }
  private isShut(path: string): boolean {
    if (!path.endsWith('/')) return false;
    if (!this.shut.includes(path)) this.shut.push(path);
    return true;
  }
  setFiles(entry: Entry, files: FileEdit[], gone: ProjectPath[], title?: string) {
    if (files.length === 0 && gone.length === 0 && title === undefined) return;
    const list = new Map(entry.moment.files.map((f) => [f.path, f]));
    for (const path of gone) list.delete(path);
    for (const file of files) list.set(file.path, file);
    entry.moment = { ...entry.moment, files: [...list.values()], title: title ?? entry.moment.title };
  }

  /** Files that were there all along, for a log that lost its first day. */
  adopt(tree: ReadonlyMap<ProjectPath, string>): void {
    for (const [path, key] of tree) {
      if (this.isShut(path) || this.byPath.has(path) || this.base.has(path)) continue;
      this.base.set(path, key);
      this.tree.set(path, key);
    }
  }

  /** After reading a log: nothing is still open, and moments that never got their change are gone. */
  settle(): void {
    const empty = (entry: Entry) =>
      entry.runs.size === 0 && ['edit', 'outside', 'agent-turn', 'went-back'].includes(entry.moment.kind);
    const keep = this.entries.filter((entry) => {
      if (entry.moment.open) entry.moment = { ...entry.moment, open: false };
      return !empty(entry);
    });
    if (keep.length === this.entries.length) return;
    this.byId = new Map(keep.map((entry) => [entry.moment.id, entry]));
    this.entries.splice(0, this.entries.length, ...keep);
  }

  /** Every content some moment, or going back to it, could still ask for. */
  needed(): Set<string> {
    const keys = new Set<string>();
    const add = (key: Key) => {
      if (key && !isBig(key)) keys.add(key);
    };
    for (const key of this.base.values()) add(key);
    for (const step of this.steps) {
      add(step.before);
      add(step.after);
    }
    return keys;
  }

  /**
   * The same timeline without some of its moments, as events for a fresh log. Every moment that
   * stays sees exactly the same project on both of its sides.
   */
  without(drop: ReadonlySet<string>): Event[] {
    const kept = this.entries.filter(({ moment }) => !drop.has(moment.id));
    const edges = [...new Set(kept.flatMap(({ from, to }) => [from, to]))].sort((a, b) => a - b);
    const hasEdge = (after: number, upTo: number) => {
      let low = 0;
      let high = edges.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if ((edges[middle] as number) <= after) low = middle + 1;
        else high = middle;
      }
      return low < edges.length && (edges[low] as number) <= upTo;
    };
    const steps: Array<Step | null> = this.steps.map((s) => ({
      ...s,
      owner: s.owner !== null && drop.has(s.owner) ? null : s.owner,
    }));
    for (const list of this.byPath.values()) {
      let previous: Step | null = null;
      for (const { n } of list) {
        const step = steps[n] as Step;
        if (previous && previous.owner === step.owner && !hasEdge(previous.n, step.n)) {
          step.before = previous.before;
          steps[previous.n] = null;
          if (step.before === step.after) {
            steps[n] = null;
            previous = null;
            continue;
          }
        }
        previous = step;
      }
    }

    const events: Event[] = [];
    const starts = new Map<number, Entry[]>();
    const ends = new Map<number, Entry[]>();
    const note = (map: Map<number, Entry[]>, at: number, entry: Entry) =>
      map.set(at, [...(map.get(at) ?? []), entry]);
    for (const entry of kept) {
      note(starts, entry.from, entry);
      if (entry.to > entry.from) note(ends, entry.to, entry);
    }
    let clock = 0;
    const tick = (at: number) => {
      clock = Math.max(clock, at);
      return clock;
    };
    let open: Extract<Event, { e: 'moment' | 'edit' }> | null = null;
    for (let position = 0; position <= steps.length; position++) {
      for (const { moment } of ends.get(position) ?? []) {
        if (steps[position - 1]?.owner === moment.id) continue;
        events.push({ e: 'to', at: clock, id: moment.id });
        open = null;
      }
      for (const { moment } of starts.get(position) ?? []) {
        const { files, open: stillOpen, ...saved } = moment;
        const at = tick(Date.parse(moment.at) || 0);
        open = null;
        if (moment.kind === 'start') {
          events.push({ e: 'start', at, moment: saved, tree: this.firstTree() });
        } else {
          const event: Event = { e: 'moment', at, moment: saved, steps: [], files };
          if (stillOpen) event.open = true;
          events.push(event);
          open = event;
        }
      }
      const step = steps[position];
      if (!step) continue;
      const owner = open?.e === 'moment' ? open.moment.id : open?.id;
      if (!open || owner !== step.owner) {
        open = { e: 'edit', at: tick(step.at), id: step.owner, steps: [] };
        events.push(open);
      }
      open.steps.push([step.path, step.before, step.after]);
    }
    return events;
  }

  static from(events: Iterable<Event>): Journal {
    const journal = new Journal();
    for (const event of events) journal.apply(event);
    return journal;
  }
}

export const sameActor = (a: Actor, b: Actor): boolean =>
  a.kind === b.kind &&
  (a.kind !== 'agent' || (b.kind === 'agent' && a.sessionId === b.sessionId)) &&
  (a.kind !== 'outside' || JSON.stringify(a) === JSON.stringify(b));
