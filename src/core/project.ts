/** One open project: its folder and the services that look after it. */

import { type FileChange, isInside, PRODUCT, type Settings } from '../shared';
import { type GraphReader, GraphService } from './analysis/service';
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
  /** Reads the code somewhere else than in this thread. The desktop uses a process of its own. */
  readGraph?: (listFiles: () => Promise<string[]>, emitter: Emitter) => GraphReader;
  /** Where notes are kept. Later changes come through the `settings:changed` event. */
  keepNotesIn?: () => Settings['notes']['keepIn'];
}
/** How long an agent gets to say that a change was its own, when it could be another's too. */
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

  constructor(
    options: OpenProjectOptions,
    private emitter: Emitter,
  ) {
    this.id = options.id;
    this.root = options.root;
    this.isSample = options.isSample;
    this.folder = options.folder;
    this.data = options.data;
    this.files = new FilesService(options.folder, {
      hide: options.hide,
      trash: options.trash,
      attribution: this.attribution,
      changed: (changes) => this.changed(changes),
    });
    const list = () => this.files.all();
    this.graph = options.readGraph?.(list, emitter) ?? new GraphService(options.folder, list, emitter);
    const tracked = async () => (await list()).filter((path) => !isOurs(path));
    this.history = new HistoryService(options.folder, options.data, tracked, emitter, {
      attribution: this.attribution,
      settings: options.history,
      entries: (folder) => this.files.list(folder),
      symbols: (path, text) => this.graph.parseText(path, text),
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
    await this.history.start();
    await this.notes.start();
  }
  async stop() {
    for (const stopper of this.stoppers) await stopper();
    for (const look of [...this.contested]) await look();
    await this.notes.stop();
    await this.graph.stop?.();
    await this.history.stop?.();
  }
  private stoppers = new Set<() => Promise<void>>();
  /** Work to finish while the project is still whole, such as ending agents' turns. */
  beforeStop(stopper: () => Promise<void>) {
    this.stoppers.add(stopper);
  }

  /** Changes two agents may have made. Each says so itself in a moment, when its step is over. */
  private contested = new Set<() => Promise<void>>();
  /** The folder watcher saw these change. It can't see who did it, so that's worked out here. */
  async noticed(changes: Array<Omit<FileChange, 'actor'>>): Promise<void> {
    const whose = (change: Omit<FileChange, 'actor'>) => ({
      ...change,
      actor: this.attribution.actorFor(change.path),
    });
    const unsure = changes.filter((change) => this.attribution.isContested(change.path));
    const sure = changes.filter((change) => !unsure.includes(change));
    if (unsure.length > 0) {
      const look = async () => {
        clearTimeout(timer);
        if (!this.contested.delete(look)) return;
        for (const change of unsure.map(whose)) {
          // Nothing new on the timeline: the agent that did it has told already.
          const fresh = change.kind !== 'file' || (await this.history.record([change.path], change.actor));
          if (fresh) await this.changed([change]);
        }
      };
      const timer = setTimeout(() => {
        void look().catch((error) => console.error('[project] a change was not noted', error));
      }, CONTESTED);
      this.contested.add(look);
    }
    if (sure.length > 0) await this.changed(sure.map(whose));
  }

  /**
   * The one door for "files changed on disk". The person's saves, agents and the folder
   * watcher all come through here, so hearing about the same change twice must do nothing.
   */
  async changed(changes: FileChange[]) {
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
      if (actor)
        await this.history.record(
          group.map((change) => change.path),
          actor,
        );
    }
    if (files.length > 0) await this.graph.filesChanged(files.map((change) => change.path));
  }
}
