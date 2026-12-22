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
    // Names the person wants to keep out of sight leave the blueprint right away, not next time.
    let hidden = this.options.hide().join('\n');
    this.stopListening = this.emitter.on('settings:changed', ({ files }) => {
      const now = files.hide.join('\n');
      if (now === hidden) return;
      hidden = now;
      this.graph.rebuild().catch((error) => console.error('[project] hidden names', error));
    });
  }
  /** Everything gets to stop, also after something couldn't. The first problem is told at the end. */
  async stop() {
    this.stopListening();
    const problems: unknown[] = [];
    for (const stop of [
      ...this.stoppers,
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
