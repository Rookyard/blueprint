/** One open project: its folder and the services that look after it. */
import type { FileChange } from '../shared';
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
  /** Moves to the Recycle Bin on the desktop. */
  trash: (paths: string[]) => Promise<void>;
  /** Reads the code somewhere else than in this thread. The desktop uses a process of its own. */
  readGraph?: (listFiles: () => Promise<string[]>, emitter: Emitter) => GraphReader;
}

export class OpenProject {
  readonly id: string;
  readonly root: string | null;
  readonly isSample: boolean;
  readonly folder: Folder;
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
    this.files = new FilesService(options.folder, {
      hide: options.hide,
      trash: options.trash,
      attribution: this.attribution,
      changed: (changes) => this.changed(changes),
    });
    const list = () => this.files.all();
    this.graph = options.readGraph?.(list, emitter) ?? new GraphService(options.folder, list, emitter);
    this.history = new HistoryService(options.folder, list, emitter);
    this.notes = new NotesService(emitter);
  }

  async start() {
    await this.history.start();
  }
  async stop() {
    await this.graph.stop();
  }

  /**
   * The one door for "files changed on disk". The person's saves, agents and the folder
   * watcher all come through here, so hearing about the same change twice must do nothing.
   */
  async changed(changes: FileChange[]) {
    this.files.noticed(changes);
    this.emitter.emit('files:changed', changes);
    const files = changes.filter((change) => change.kind === 'file' && !change.ignored);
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
