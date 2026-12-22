/** One open project: its folder and the services that look after it. */
import { type FileChange, isInside, PRODUCT, type Settings } from '../shared';
import { GraphService } from './analysis/service';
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
  /** Moves to the Recycle Bin on the desktop. */
  trash: (paths: string[]) => Promise<void>;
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
  readonly attribution = new ChangeAttribution();
  readonly files: FilesService;
  readonly graph: GraphService;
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
    this.files = new FilesService(options.folder, {
      hide: options.hide,
      trash: options.trash,
      attribution: this.attribution,
      changed: (changes) => this.changed(changes),
    });
    const list = () => this.files.all();
    this.graph = new GraphService(options.folder, list, emitter);
    const tracked = async () => (await list()).filter((path) => !isOurs(path));
    this.history = new HistoryService(options.folder, tracked, emitter);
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
    await this.notes.stop();
  }

  /**
   * The one door for "files changed on disk". The person's saves, agents and the folder
   * watcher all come through here, so hearing about the same change twice must do nothing.
   */
  async changed(changes: FileChange[]) {
    this.emitter.emit('files:changed', changes);
    const files = changes.filter((change) => change.kind === 'file' && !isOurs(change.path));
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
