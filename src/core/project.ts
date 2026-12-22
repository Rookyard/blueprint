/** One open project: its folder and the services that look after it. */

import { type Actor, type FileChange, isInside, PRODUCT, type ProjectPath, type Settings } from '../shared';
import type { GraphReader } from './analysis/service';
import { ChangeAttribution } from './attribution';
import type { Emitter } from './emitter';
import { FilesService } from './files/service';
import { HistoryService } from './history/service';
import { NotesService } from './notes/service';
import type { Folder } from './platform';

export interface OpenProjectOptions {
  id: string;
  root: string | null;
  isSample: boolean;
  folder: Folder;
  /** Blueprint's own folder for this project's timeline and notes. */
  data: Folder;
  hide: () => string[];
  /** How long and how much the timeline keeps. */
  history?: () => Settings['history'];
  /** Moves to the Recycle Bin on the desktop. */
  trash: (paths: string[]) => Promise<void>;
  /**
   * Reads the code. The desktop does it in a process of its own and must never load the compiler
   * itself, so nothing here imports it. Everyone else can use `readHere` from `core/analysis/service`.
   */
  readGraph: (listFiles: () => Promise<string[]>, emitter: Emitter) => GraphReader;
  /** Where notes are kept. Later changes come through the `settings:changed` event. */
  keepNotesIn?: () => Settings['notes']['keepIn'];
}
/** After this long, a change goes on the timeline without the names of the functions it touched. */
const PATIENCE = 4000;
/** How long an agent gets to say that a change was its own, when it could be somebody else's too. */
const CONTESTED = 500;
/** Notes kept inside the project aren't code: they stay out of the timeline and the blueprint. */
const isOurs = (path: string) => isInside(path, PRODUCT.projectFolder);

export class OpenProject {
  readonly id: string;
  readonly root: string | null;
  readonly isSample: boolean;
  readonly folder: Folder;
  /** Blueprint's own folder for this project. */
  readonly data: Folder;
  readonly attribution = new ChangeAttribution();
  readonly files: FilesService;
  readonly graph: GraphReader;
  readonly history: HistoryService;
  readonly notes: NotesService;
  /** Moves to the Recycle Bin. */
  readonly trash: OpenProjectOptions['trash'];

  private stopListening = () => {};

  constructor(
    private options: OpenProjectOptions,
    private emitter: Emitter,
  ) {
    this.id = options.id;
    this.root = options.root;
    this.isSample = options.isSample;
    this.folder = options.folder;
    this.data = options.data;
    this.trash = options.trash;
    this.files = new FilesService(options.folder, {
      hide: options.hide,
      trash: options.trash,
      attribution: this.attribution,
      before: (paths) => this.history.lookBefore(paths),
      changed: (changes) => this.changed(changes),
    });
    const list = () => this.files.all();
    this.graph = options.readGraph(list, emitter);
    const tracked = async () => (await list()).filter((path) => !isOurs(path));
    this.history = new HistoryService(options.folder, options.data, tracked, emitter, {
      attribution: this.attribution,
      settings: options.history,
      entries: (folder) => this.files.list(folder),
      shut: () => this.files.shut,
      symbols: (path, text) => this.graph.parseText(path, text),
      // Saving waits for the timeline, so it can't wait forever for a reader that got stuck.
      touched: (path, before, after) =>
        Promise.race([
          this.graph.touched(path, before, after),
          new Promise<[]>((resolve) => setTimeout(resolve, PATIENCE, [])),
        ]),
      changed: (changes) => this.changed(changes),
    });
    this.notes = new NotesService({
      emitter,
      folder: options.folder,
      data: options.data,
      graph: () => this.graph.get(),
      keepIn: options.keepNotesIn,
    });
  }

  async start() {
    await (await this.begin()).caughtUp;
  }
  /**
   * Resolves when the project can be shown. In a big one the timeline is still looking at every file
   * then, until `caughtUp`. Saving and agents' turns wait for that, so nothing changes unseen.
   */
  async begin(): Promise<{ caughtUp: Promise<void> }> {
    const { caughtUp } = await this.history.begin();
    this.files.holdUntil(caughtUp);
    void caughtUp.then(() => this.files.tidy()).catch(() => {});
    await this.notes.start();
    // Names the person wants to keep out of sight leave the blueprint right away, not next time.
    let hidden = this.options.hide().join('\n');
    this.stopListening = this.emitter.on('settings:changed', ({ files }) => {
      const now = files.hide.join('\n');
      if (now === hidden) return;
      hidden = now;
      this.graph.rebuild().catch((error) => console.error('[project] hidden names', error));
    });
    return { caughtUp };
  }
  /** Everything gets to stop, also after something couldn't. The first problem is told at the end. */
  async stop() {
    this.stopListening();
    const problems: unknown[] = [];
    for (const stop of [
      ...this.stoppers,
      // Agents that were just stopped may have left some, so this looks at its turn.
      async () => {
        for (const look of [...this.contested]) await look();
      },
      () => this.notes.stop(),
      () => this.graph.stop(),
      () => this.history.stop(),
    ]) {
      try {
        await stop();
      } catch (error) {
        problems.push(error);
      }
    }
    if (problems.length > 0) throw problems[0];
  }
  private stoppers = new Set<() => Promise<void>>();
  /** Work to finish while the project is still whole, such as ending agents' turns. */
  beforeStop(stopper: () => Promise<void>) {
    this.stoppers.add(stopper);
  }

  /** Changes an agent may have made. It says so itself in a moment, when its step is over. */
  private contested = new Set<() => Promise<void>>();
  /** Files everyone heard about while the ones above were waiting. */
  private heard = new Set<ProjectPath>();
  /**
   * What the folder watcher saw. It knows where, not who, so that's worked out here. It also sees what
   * the person just saved in here, a moment after everyone was told. That's still theirs, but the next
   * change to it isn't.
   */
  async noticed(changes: Array<Omit<FileChange, 'actor'>>): Promise<void> {
    const sure: FileChange[] = [];
    const unsure: FileChange[] = [];
    for (const change of changes) {
      const { path } = change;
      const follows = change.kind === 'file' && !change.ignored && !isOurs(path);
      const saved = this.attribution.justSaved(path);
      const isEcho = saved && !change.ignored && (await this.history.knows(path));
      const actor = isEcho ? saved : this.attribution.actorFor(path);
      const isOpen = this.attribution.isContested(path) || (actor.kind === 'outside' && actor.while);
      (follows && !isEcho && isOpen ? unsure : sure).push({ ...change, actor });
    }
    if (unsure.length > 0) {
      const look = async () => {
        clearTimeout(timer);
        if (!this.contested.delete(look)) return;
        // What's on the timeline by now was told by whoever did it.
        const known = await this.history.credited(unsure.map((change) => change.path));
        const open = unsure.filter(({ path }) => !(known.has(path) && this.heard.has(path)));
        if (this.contested.size === 0) this.heard.clear();
        const claimed = (change: FileChange): Actor => {
          const actor = this.attribution.actorFor(change.path);
          return actor.kind === 'outside' ? change.actor : actor;
        };
        if (open.length === 0) return;
        await this.changed(
          open.map((change) => ({ ...change, actor: known.get(change.path) ?? claimed(change) })),
        );
      };
      const timer = setTimeout(() => {
        void look().catch((error) => console.error('[project] a change was not noted', error));
      }, CONTESTED);
      this.contested.add(look);
    }
    if (sure.length > 0) await this.changed(sure);
  }

  /**
   * The one door for "files changed on disk". The person's saves, agents and the folder
   * watcher all come through here, so hearing about the same change twice must do nothing.
   */
  async changed(changes: FileChange[]) {
    if (this.contested.size > 0) for (const { path } of changes) this.heard.add(path);
    this.files.noticed(changes);
    this.emitter.emit('files:changed', changes);
    const files = changes.filter(
      (change) => change.kind === 'file' && !change.ignored && !isOurs(change.path),
    );
    const own = changes.find((change) => change.kind === 'file' && isOurs(change.path));
    if (own) {
      await this.notes.changedOnDisk(
        changes.map((change) => change.path),
        own.actor,
      );
    }
    const byActor = new Map<string, FileChange[]>();
    for (const change of files) {
      const key = JSON.stringify(change.actor);
      byActor.set(key, [...(byActor.get(key) ?? []), change]);
    }
    for (const group of byActor.values()) {
      const actor = group[0]?.actor;
      if (!actor) continue;
      const paths = group.map((change) => change.path);
      await this.history.record(paths, actor);
      if (actor.kind === 'you') for (const path of paths) this.attribution.happened(path);
    }
    if (files.length > 0) await this.graph.filesChanged(files.map((change) => change.path));
  }
}
