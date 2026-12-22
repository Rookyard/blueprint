/**
 * Notes: what people and agents wrote about the code. They're saved, they follow the code when
 * it's renamed or moved, and nothing but a person's own click ever removes one.
 */
import type {
  Actor,
  FileChange,
  GraphDelta,
  Moment,
  Note,
  NoteDraft,
  NoteKind,
  NotesApi,
  ProjectGraph,
  ProjectPath,
  Settings,
  SymbolId,
  SymbolNode,
  Unsubscribe,
} from '../../shared';
import {
  AppError,
  baseName,
  symbolId as makeSymbolId,
  nameOfSymbol,
  newId,
  PRODUCT,
  pathOfSymbol,
  toProjectPath,
} from '../../shared';
import type { Emitter } from '../emitter';
import { type Folder, toBytes, toText } from '../platform';
import type { NoteBook } from '../ports';
import {
  type Book,
  emptyBook,
  type FileAnchor,
  mergeInto,
  type Reading,
  readBook,
  type StoredNote,
  writeBook,
} from './book';
import {
  type Candidate,
  codeOf,
  hashText,
  overlap,
  type Print,
  pairUp,
  printOf,
  samePrint,
  seenOf,
} from './follow';

export type KeepIn = Settings['notes']['keepIn'];
export interface NotesOptions {
  emitter: Emitter;
  /** The project itself. */
  folder: Folder;
  /** The app's own folder for this project. */
  data: Folder;
  graph: () => Promise<ProjectGraph>;
  keepIn?: () => KeepIn;
}

const IN_APP = 'notes.json';
const IN_PROJECT = `${PRODUCT.projectFolder}/notes.json`;
const BACKUP = 'notes.backup.json';
const TITLE = 200;
const BODY = 20_000;
/** Something that appeared this recently may be a renamed or moved version of something else. */
const LATELY = 5 * 60_000;
/** A note this young that's missing from the file was lost in a race, not taken out on purpose. */
const YOUNG = 15_000;
/** A note may arrive a little before the blueprint has seen the function it's about. */
const PATIENCE = 20_000;
const KINDS: NoteKind[] = ['why', 'how', 'careful', 'todo'];

type State = Note['state'];
type Patch = Partial<Pick<Note, 'title' | 'body' | 'kind' | 'done' | 'symbolId' | 'path'>>;

export class NotesService implements NotesApi, NoteBook {
  private book: Book = emptyBook();
  /** Worked out from the code, so it's never saved. */
  private states = new Map<string, State>();
  /** Removed in this session, for undo. */
  private bin = new Map<string, StoredNote>();
  /** Boxes in the blueprint, and when each appeared. 0 for those that were there from the start. */
  private known = new Map<SymbolId, number>();
  private knownFiles = new Map<ProjectPath, number>();
  private ready = false;
  private savedAt = new Map<string, number>();
  private waiting = new Map<string, Set<string>>();
  private keepIn: KeepIn;
  private lastText = '';
  private queue: Promise<unknown> = Promise.resolve();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private subscriptions: Unsubscribe[] = [];
  private pending: { ids: Set<string>; files: Set<string>; first: boolean; appeared: boolean } | null = null;
  /** Files that turned up lately, for notes about files the blueprint doesn't read. */
  private added = new Map<ProjectPath, number>();
  /** Only where a function was last seen changed: worth keeping, not worth a write of its own. */
  private smallChanges = false;
  private stopped = false;

  constructor(private options: NotesOptions) {
    this.keepIn = options.keepIn?.() ?? 'app';
  }

  async start(): Promise<void> {
    const { emitter } = this.options;
    this.subscriptions = [
      emitter.on('graph:changed', (delta) => this.graphChanged(delta)),
      emitter.on('files:changed', (changes) => this.filesChanged(changes)),
      emitter.on('history:added', (moment) => this.momentClosed(moment)),
      emitter.on('history:updated', (moment) => this.momentClosed(moment)),
      emitter.on('settings:changed', ({ notes }) => {
        // Compared when it's this one's turn: an earlier move may still be going on.
        this.inTurn(async () => {
          if (notes.keepIn !== this.keepIn) await this.moveTo(notes.keepIn);
        }).catch((error) =>
          console.error("[notes] the notes couldn't be moved and stay where they were", error),
        );
      }),
    ];
    await this.inTurn(() => this.load()).catch((error) =>
      // Nothing is written until the file can be read again: saving always reads first.
      console.error("[notes] the notes couldn't be read", error),
    );
  }
  async stop(): Promise<void> {
    for (const off of this.subscriptions) off();
    this.subscriptions = [];
    const unsaved = this.timers.has('save') || (this.smallChanges && this.keepIn === 'app');
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    await this.inTurn(async () => {
      if (unsaved) await this.save();
    }).catch((error) => console.error('[notes] the last changes to notes were not saved', error));
    this.stopped = true;
  }

  // What the screens and agents use.

  async list(): Promise<Note[]> {
    await this.queue;
    return [...this.book.notes.values()].map((note) => this.show(note));
  }

  add(draft: NoteDraft, author: Actor = { kind: 'you' }, momentId?: string, at = new Date()): Promise<Note> {
    return this.inTurn(async () => {
      const { title, body } = checkWords(draft.title, draft.body);
      const graph = await this.options.graph();
      const target = findTarget(graph, draft);
      const time = at.toISOString();
      const kind = KINDS.includes(draft.kind as NoteKind) ? (draft.kind as NoteKind) : 'why';
      const twin = author.kind === 'agent' ? this.sameNote(target, title, author.agentId) : undefined;
      const note: StoredNote = twin
        ? { ...twin, title, body, kind, author, createdAt: time, updatedAt: time, momentId, done: false }
        : {
            id: newId('n'),
            path: target.path,
            symbolId: target.symbolId,
            symbolName: target.symbolId ? nameOfSymbol(target.symbolId) : null,
            kind,
            title,
            body,
            author,
            createdAt: time,
            updatedAt: time,
            momentId,
            done: false,
            stamp: 0,
          };
      await this.anchor(note, graph);
      await this.keep(note);
      if (author.kind === 'agent' && !momentId) {
        const ids = this.waiting.get(author.sessionId) ?? new Set();
        this.waiting.set(author.sessionId, ids.add(note.id));
      }
      return this.show(note);
    });
  }

  edit(id: string, patch: Patch): Promise<Note> {
    return this.inTurn(async () => {
      const old = this.need(id);
      const next: StoredNote = { ...old };
      if (patch.title !== undefined || patch.body !== undefined) {
        Object.assign(next, checkWords(patch.title ?? old.title, patch.body ?? old.body));
      }
      if (patch.kind && KINDS.includes(patch.kind)) next.kind = patch.kind;
      if (typeof patch.done === 'boolean') next.done = patch.done;
      const rewritten = next.title !== old.title || next.body !== old.body;
      if (rewritten || next.kind !== old.kind) next.updatedAt = new Date().toISOString();
      // Saying where a note belongs, or writing it again, means it's right for the code as it is now.
      const placed = patch.symbolId !== undefined || patch.path !== undefined;
      if (placed || rewritten) {
        const graph = await this.options.graph();
        if (placed) {
          const target = findTarget(graph, {
            path: patch.path ?? (patch.symbolId ? pathOfSymbol(patch.symbolId) : old.path),
            symbolId: patch.symbolId === undefined ? old.symbolId : patch.symbolId,
          });
          next.path = target.path;
          next.symbolId = target.symbolId;
          if (target.symbolId !== old.symbolId) {
            next.symbolName = target.symbolId ? nameOfSymbol(target.symbolId) : null;
          }
        }
        await this.anchor(next, graph);
      }
      await this.keep(next, old);
      return this.show(next);
    });
  }

  reply(id: string, body: string, author: Actor = { kind: 'you' }): Promise<Note> {
    return this.inTurn(async () => {
      const old = this.need(id);
      const text = typeof body === 'string' ? body.trim() : '';
      if (!text) throw new AppError('note-empty', 'A reply needs a few words.');
      if (text.length > BODY) throw new AppError('note-too-long', 'That reply is too long to keep.');
      const reply = { id: newId('r'), body: text, author, at: new Date().toISOString() };
      const next = { ...old, replies: [...(old.replies ?? []), reply] };
      await this.keep(next, old);
      return this.show(next);
    });
  }

  remove(id: string): Promise<void> {
    return this.inTurn(async () => {
      const note = this.book.notes.get(id);
      if (!note) return;
      this.book.notes.delete(id);
      this.book.gone.set(id, Math.max(Date.now(), note.stamp));
      try {
        await this.save();
      } catch (error) {
        this.book.notes.set(id, note);
        this.book.gone.delete(id);
        throw couldNotSave(error);
      }
      this.bin.set(id, note);
      this.tell([], [id]);
    });
  }

  restore(id: string): Promise<Note> {
    return this.inTurn(async () => {
      const note = this.bin.get(id);
      if (!note) throw new AppError('no-note', "That note can't be brought back.");
      const removedAt = this.book.gone.get(id) ?? 0;
      this.book.gone.delete(id);
      const back = { ...note, stamp: removedAt };
      await this.anchorState(back);
      await this.keep(back);
      this.bin.delete(id);
      return this.show(back);
    });
  }

  /**
   * The notes file inside the project changed: another copy of the app, a teammate's changes
   * coming in through git, or someone's editor.
   */
  changedOnDisk(paths: ProjectPath[], actor: Actor): Promise<void> {
    if (this.keepIn !== 'project' || !paths.includes(IN_PROJECT)) return Promise.resolve();
    return this.inTurn(async () => {
      const reading = await this.read(this.options.folder, IN_PROJECT);
      if (reading?.text === this.lastText) return;
      const theirs = reading?.book ?? emptyBook();
      const { changed, removed } = mergeInto(this.book, theirs);
      for (const id of changed) this.savedAt.set(id, 0);
      // Another branch has its own notes. Going back in time inside the app must not cost any.
      const missing = [...this.book.notes.keys()].filter((id) => !theirs.notes.has(id));
      const young = (id: string) => Date.now() - (this.savedAt.get(id) ?? Date.now()) < YOUNG;
      const mayDrop = actor.kind === 'outside' || actor.kind === 'agent';
      const lost = missing.filter((id) => !mayDrop || young(id));
      for (const id of missing) {
        if (lost.includes(id)) continue;
        this.book.notes.delete(id);
        removed.push(id);
      }
      this.lastText = reading?.text ?? '';
      await this.look(changed, false);
      this.tell(changed, removed);
      if (lost.length > 0 || reading?.health === 'repaired') this.saveSoon(400);
    });
  }

  // Keeping them.

  /** One thing at a time, in order, so nothing is ever based on something half done. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }
  private place(keepIn = this.keepIn): { folder: Folder; path: string } {
    return keepIn === 'project'
      ? { folder: this.options.folder, path: IN_PROJECT }
      : { folder: this.options.data, path: IN_APP };
  }

  private async read(folder: Folder, path: string): Promise<(Reading & { text: string }) | null> {
    const bytes = await folder.read(path);
    if (!bytes) return null;
    const text = toText(bytes);
    if (text.trim() === '') return null;
    const reading = readBook(text);
    if (reading.health !== 'good') {
      console.error(`[notes] ${path} was ${reading.health}, a copy is kept`);
      const copy = `notes.damaged-${hashText(text).toString(36)}.json`;
      if (!(await this.options.data.stat(copy))) await this.options.data.write(copy, bytes);
    }
    return { ...reading, text };
  }

  private async load() {
    const { data, folder } = this.options;
    const { folder: home, path } = this.place();
    const main = await this.read(home, path);
    this.book = main?.book ?? emptyBook();
    this.lastText = main?.text ?? '';
    const lostApart = main ? main.health !== 'good' : this.keepIn === 'app';
    if (lostApart) {
      const backup = await this.read(data, BACKUP);
      if (backup) mergeInto(this.book, backup.book);
    }
    if (this.keepIn === 'app') {
      // A teammate keeps notes in the project. Show them, and leave their file alone.
      const shared = await this.read(folder, IN_PROJECT);
      if (shared) mergeInto(this.book, shared.book);
    } else if (await data.stat(IN_APP)) {
      const older = await this.read(data, IN_APP);
      if (older) mergeInto(this.book, older.book);
      await this.save();
      await data.remove(IN_APP);
    }
    for (const id of this.book.notes.keys()) this.savedAt.set(id, 0);
    if (this.ready) await this.look([...this.book.notes.keys()], false);
    if (this.book.notes.size > 0) this.tell([...this.book.notes.keys()], []);
  }

  /** Reads what's there, adds what another writer put in since, writes, and checks that it held. */
  private async save() {
    clearTimeout(this.timers.get('save'));
    this.timers.delete('save');
    const { folder, path } = this.place();
    for (let attempt = 0; attempt < 4; attempt++) {
      const bytes = await folder.read(path);
      const there = bytes ? toText(bytes) : null;
      if (there !== null && there !== this.lastText) {
        const disk = await this.read(folder, path);
        const { changed, removed } = mergeInto(this.book, disk?.book ?? emptyBook());
        for (const id of changed) this.savedAt.set(id, 0);
        this.tell(changed, removed);
      }
      const text = writeBook(this.book);
      if (there !== text) {
        if (there === null && this.book.notes.size + this.book.gone.size === 0) return;
        await folder.write(path, toBytes(text));
      }
      this.lastText = text;
      const now = await folder.read(path);
      if (now && toText(now) === text) break;
    }
    this.smallChanges = false;
    for (const id of this.book.notes.keys()) if (!this.savedAt.has(id)) this.savedAt.set(id, Date.now());
    // The copy is only for repairs, so a problem with it is no reason to fail.
    await this.options.data.write(BACKUP, toBytes(this.lastText)).catch(() => {});
    this.checkLater();
  }
  /** Someone who read the file before we wrote may write it after us. Look once more. */
  private checkLater() {
    if (this.timers.has('check')) return;
    this.after('check', 700, async () => {
      const { folder, path } = this.place();
      const bytes = await folder.read(path);
      if (bytes && toText(bytes) === this.lastText) return;
      if (!bytes && this.keepIn === 'project') return;
      await this.save();
    });
  }
  private saveSoon(ms = 1200) {
    if (!this.timers.has('save')) this.after('save', ms, () => this.save());
  }
  private after(name: string, ms: number, work: () => Promise<void>) {
    clearTimeout(this.timers.get(name));
    if (this.stopped) return;
    const timer = setTimeout(() => {
      this.timers.delete(name);
      this.inTurn(work).catch((error) => console.error(`[notes] ${name}`, error));
    }, ms);
    // Never the reason a program stays open.
    (timer as { unref?: () => void }).unref?.();
    this.timers.set(name, timer);
  }

  private async moveTo(keepIn: KeepIn) {
    const from = this.place();
    const before = this.keepIn;
    if (this.timers.has('save')) await this.save();
    this.keepIn = keepIn;
    const to = this.place();
    this.lastText = '';
    try {
      const there = await this.read(to.folder, to.path);
      if (there) {
        const { changed, removed } = mergeInto(this.book, there.book);
        this.tell(changed, removed);
      }
      await this.save();
      const written = await this.read(to.folder, to.path);
      const complete = [...this.book.notes.keys()].every((id) => written?.book.notes.has(id));
      if (!complete) throw new Error('the new file is not complete');
    } catch (error) {
      this.keepIn = before;
      throw error;
    }
    if (before === 'project' && (await this.isInGit())) return;
    await from.folder.remove(from.path);
    if (before === 'project' && (await from.folder.list(PRODUCT.projectFolder)).length === 0) {
      await from.folder.remove(PRODUCT.projectFolder);
    }
  }

  /** A notes file the team keeps in git isn't ours to delete, so then it's copied, not moved. */
  private async isInGit(): Promise<boolean> {
    const { folder } = this.options;
    const git = await folder.stat('.git');
    if (!git) return false;
    // In a work tree `.git` is a small file that points elsewhere. Assume the careful answer.
    if (git.kind === 'file') return true;
    const index = await folder.read('.git/index');
    return index !== null && toText(index).includes(IN_PROJECT);
  }

  private async keep(note: StoredNote, old?: StoredNote) {
    const state = this.states.get(note.id);
    note.stamp = Math.max(Date.now(), note.stamp + 1, (old?.stamp ?? 0) + 1);
    this.book.notes.set(note.id, note);
    try {
      await this.save();
    } catch (error) {
      if (old) this.book.notes.set(note.id, old);
      else this.book.notes.delete(note.id);
      if (state) this.states.set(note.id, state);
      throw couldNotSave(error);
    }
    this.tell([note.id], []);
  }
  private need(id: string): StoredNote {
    const note = this.book.notes.get(id);
    if (!note) throw new AppError('no-note', "That note isn't there anymore.");
    return note;
  }
  private show(note: StoredNote): Note {
    const { stamp: _stamp, code: _code, file: _file, ...rest } = note;
    return { ...rest, state: this.states.get(note.id) ?? 'fresh' };
  }
  private tell(changed: string[], removed: string[]) {
    // The project was closed meanwhile, and another one may be open.
    if (this.stopped) return;
    const upserted = [...new Set(changed)]
      .map((id) => this.book.notes.get(id))
      .filter((n) => n !== undefined)
      .map((n) => this.show(n));
    if (upserted.length + removed.length > 0) {
      this.options.emitter.emit('notes:changed', { upserted, removed });
    }
  }
  /** The same agent saying the same thing about the same function again. */
  private sameNote(target: { path: string; symbolId: string | null }, title: string, agentId: string) {
    return [...this.book.notes.values()].find(
      (n) =>
        n.path === target.path &&
        n.symbolId === target.symbolId &&
        n.author.kind === 'agent' &&
        n.author.agentId === agentId &&
        n.title.toLowerCase() === title.toLowerCase(),
    );
  }

  /** An agent's notes belong to the moment on the timeline that its turn becomes. */
  private momentClosed(moment: Moment) {
    if (moment.open || !moment.sessionId || moment.actor.kind !== 'agent') return;
    const ids = this.waiting.get(moment.sessionId);
    if (!ids) return;
    this.waiting.delete(moment.sessionId);
    void this.inTurn(async () => {
      const changed: string[] = [];
      for (const id of ids) {
        const note = this.book.notes.get(id);
        if (!note || note.momentId) continue;
        this.book.notes.set(id, { ...note, momentId: moment.id, stamp: note.stamp + 1 });
        changed.push(id);
      }
      if (changed.length > 0) this.saveSoon();
      this.tell(changed, []);
    });
  }

  // Following the code.

  private async textOf(path: ProjectPath): Promise<string | null> {
    const bytes = await this.options.folder.read(path).catch(() => null);
    return bytes ? toText(bytes) : null;
  }
  private async printNow(symbol: SymbolNode, texts = new Map<string, string | null>()): Promise<Print> {
    let text = texts.get(symbol.path);
    if (text === undefined) {
      text = await this.textOf(symbol.path);
      texts.set(symbol.path, text);
    }
    return printOf(symbol, text === null ? null : codeOf(text, symbol));
  }
  private async fileNow(graph: ProjectGraph, path: ProjectPath): Promise<FileAnchor | null> {
    const text = await this.textOf(path);
    if (text === null) return null;
    const seen = hashText(text.replace(/\s+/g, ' ')).toString(36);
    return { written: seen, seen, inside: insideOf(graph, path) };
  }

  /** Remembers what the code looks like right now, as the thing this note is about. */
  private async anchor(note: StoredNote, graph: ProjectGraph) {
    note.code = undefined;
    note.file = undefined;
    const symbol = note.symbolId ? graph.symbols[note.symbolId] : undefined;
    if (symbol) {
      const print = await this.printNow(symbol);
      note.code = { written: { hash: print.hash, shape: print.shape }, seen: seenOf(symbol, print) };
      this.states.set(note.id, 'fresh');
      return;
    }
    if (!note.symbolId) note.file = (await this.fileNow(graph, note.path)) ?? undefined;
    this.states.set(note.id, 'fresh');
    // Not in the blueprint yet, or not at all. Look again when it changes, or after a while.
    if (note.symbolId || !note.file) {
      this.after(`wait ${note.id}`, PATIENCE, () => this.look([note.id], true));
    }
  }
  private async anchorState(note: StoredNote) {
    const graph = await this.options.graph();
    const symbol = note.symbolId ? graph.symbols[note.symbolId] : undefined;
    if (symbol && note.code) {
      const fresh = samePrint(note.code.written, await this.printNow(symbol));
      this.states.set(note.id, fresh ? 'fresh' : 'older');
    }
  }

  private graphChanged(delta: GraphDelta) {
    const now = Date.now();
    const first = !this.ready;
    this.pending ??= { ids: new Set(), files: new Set(), first: false, appeared: false };
    const { ids, files } = this.pending;
    for (const [id, symbol] of Object.entries(delta.symbols)) {
      if (symbol === null) this.known.delete(id);
      else if (!this.known.has(id)) {
        this.known.set(id, first ? 0 : now);
        this.pending.appeared = true;
      }
      ids.add(id);
    }
    for (const [path, file] of Object.entries(delta.files)) {
      if (file === null) this.knownFiles.delete(path);
      else if (!this.knownFiles.has(path)) {
        this.knownFiles.set(path, first ? 0 : now);
        this.pending.appeared = true;
      }
      files.add(path);
    }
    // While the project is still being read, a missing function only means "not there yet".
    if (delta.status !== 'ready') return;
    if (first) this.pending.first = true;
    this.ready = true;
    void this.inTurn(async () => {
      const what = this.pending;
      this.pending = null;
      if (!what) return;
      const notes = [...this.book.notes.values()].filter(
        (note) =>
          what.first ||
          (note.symbolId ? what.ids.has(note.symbolId) : what.files.has(note.path)) ||
          (what.appeared &&
            (this.states.get(note.id) === 'lost' || (note.symbolId !== null && note.code === undefined))),
      );
      await this.look(
        notes.map((n) => n.id),
        true,
        what.first,
      );
    }).catch((error) => console.error('[notes] following the code', error));
  }
  private filesChanged(changes: FileChange[]) {
    const now = Date.now();
    let matters = false;
    for (const change of changes) {
      if (change.kind !== 'file') continue;
      if (change.type === 'added') {
        this.added.set(change.path, now);
        matters = true;
      } else if (change.type === 'removed') {
        this.added.delete(change.path);
        matters = true;
      }
    }
    for (const [path, at] of this.added) if (now - at > LATELY) this.added.delete(path);
    if (!matters || this.timers.has('files')) return;
    const about = [...this.book.notes.values()].filter((n) => !n.symbolId);
    if (about.length === 0) return;
    // A moment later, when the blueprint has caught up as well.
    this.after('files', 200, () =>
      this.look(
        about.map((n) => n.id),
        true,
      ),
    );
  }

  /** Checks notes against the code: still right, older than the code, somewhere else, or lost. */
  private async look(ids: string[], tell: boolean, first = false) {
    if (ids.length === 0) return;
    const graph = await this.options.graph();
    if (graph.status !== 'ready') return;
    const texts = new Map<string, string | null>();
    const changed = new Set<string>();
    const notes = ids.map((id) => this.book.notes.get(id)).filter((n) => n !== undefined);
    const setState = (note: StoredNote, state: State) => {
      if (this.states.get(note.id) !== state) changed.add(note.id);
      this.states.set(note.id, state);
    };
    const replace = (note: StoredNote, patch: Partial<StoredNote>, stamp: boolean) => {
      const next = { ...note, ...patch, stamp: stamp ? note.stamp + 1 : note.stamp };
      this.book.notes.set(note.id, next);
      return next;
    };

    const gone = new Map<SymbolId, StoredNote[]>();
    for (const note of notes) {
      if (!note.symbolId) {
        await this.lookAtFile(note, graph, setState, (patch) => {
          changed.add(note.id);
          this.saveSoon();
          return replace(note, patch, true);
        });
        continue;
      }
      const symbol = graph.symbols[note.symbolId];
      if (!symbol) {
        gone.set(note.symbolId, [...(gone.get(note.symbolId) ?? []), note]);
        continue;
      }
      clearTimeout(this.timers.get(`wait ${note.id}`));
      this.timers.delete(`wait ${note.id}`);
      if (note.code && note.code.seen.hash === symbol.bodyHash) {
        setState(
          note,
          note.code.written.hash === symbol.bodyHash ? 'fresh' : await this.isFresh(note, symbol, texts),
        );
        continue;
      }
      const print = await this.printNow(symbol, texts);
      const written = note.code?.written ?? { hash: print.hash, shape: print.shape };
      replace(note, { code: { written, seen: seenOf(symbol, print) } }, false);
      if (note.code) this.smallChanges = true;
      else this.saveSoon();
      setState(note, samePrint(written, print) ? 'fresh' : 'older');
    }

    const found =
      gone.size > 0 ? await this.findAgain(gone, graph, texts, first) : new Map<string, Candidate>();
    for (const [id, group] of gone) {
      for (const note of group) {
        const place = found.get(id) ?? (note.code ? undefined : await this.meant(note, graph, texts));
        if (!place) {
          const waiting = !note.code && Date.now() - Date.parse(note.updatedAt) < PATIENCE - 500;
          setState(note, waiting ? 'fresh' : 'lost');
          continue;
        }
        const { symbol, print } = place;
        const written = note.code?.written ?? { hash: print.hash, shape: print.shape };
        replace(
          note,
          { symbolId: symbol.id, path: symbol.path, code: { written, seen: seenOf(symbol, print) } },
          true,
        );
        changed.add(note.id);
        setState(note, samePrint(written, print) ? 'fresh' : 'older');
        this.saveSoon();
      }
    }
    if (tell) this.tell([...changed], []);
  }
  /** A note that came before its function: the name it was given may only be nearly right. */
  private async meant(note: StoredNote, graph: ProjectGraph, texts: Map<string, string | null>) {
    const { symbolId } = findTarget(graph, note);
    const symbol = symbolId ? graph.symbols[symbolId] : undefined;
    return symbol && { symbol, print: await this.printNow(symbol, texts) };
  }
  private async isFresh(note: StoredNote, symbol: SymbolNode, texts: Map<string, string | null>) {
    const print = await this.printNow(symbol, texts);
    return note.code && samePrint(note.code.written, print) ? ('fresh' as const) : ('older' as const);
  }

  private async findAgain(
    gone: Map<SymbolId, StoredNote[]>,
    graph: ProjectGraph,
    texts: Map<string, string | null>,
    first: boolean,
  ): Promise<Map<SymbolId, Candidate>> {
    const missing = [...gone].flatMap(([id, notes]) => {
      const latest = notes.filter((n) => n.code).sort((a, b) => b.stamp - a.stamp)[0];
      return latest?.code ? [{ id, seen: latest.code.seen }] : [];
    });
    if (missing.length === 0) return new Map();
    const hashes = new Set(missing.map((m) => m.seen.hash));
    const names = new Set(missing.map((m) => nameOfSymbol(m.id).split('.').at(-1)));
    const paths = new Set(missing.map((m) => pathOfSymbol(m.id)));
    const now = Date.now();
    const candidates: Candidate[] = [];
    for (const symbol of Object.values(graph.symbols)) {
      const isNew = first ? 'maybe' : now - (this.known.get(symbol.id) ?? now) < LATELY;
      if (hashes.has(symbol.bodyHash) || names.has(symbol.name) || paths.has(symbol.path) || isNew) {
        candidates.push({ symbol, print: await this.printNow(symbol, texts), isNew });
      }
    }
    return pairUp(missing, candidates);
  }

  private async lookAtFile(
    note: StoredNote,
    graph: ProjectGraph,
    setState: (note: StoredNote, state: State) => void,
    replace: (patch: Partial<StoredNote>) => StoredNote,
  ) {
    const now = await this.fileNow(graph, note.path);
    if (now) {
      if (!note.file) {
        replace({ file: now });
        return setState(note, 'fresh');
      }
      if (note.file.inside.length === 0 && now.inside.length > 0 && now.seen === note.file.written) {
        // Written before the blueprint had read this file.
        replace({ file: now });
        return setState(note, 'fresh');
      }
      const code = now.inside.length > 0 && note.file.inside.length > 0;
      // Any edit changes the text. A note about a file of code gets old when what's inside does.
      const same = code ? overlap(note.file.inside, now.inside) === 1 : now.seen === note.file.written;
      return setState(note, same ? 'fresh' : 'older');
    }
    const file = note.file;
    const time = Date.now();
    const lately = [...this.knownFiles, ...this.added].filter(([, at]) => time - at < LATELY);
    let best: { path: string; points: number } | null = null;
    for (const path of new Set(lately.map(([p]) => p))) {
      const there = await this.fileNow(graph, path);
      if (!there) continue;
      const sameText = file !== undefined && there.seen === file.written;
      const points =
        (sameText ? 1 : 0) +
        (file ? overlap(file.inside, there.inside) : 0) +
        (baseName(path) === baseName(note.path) ? 0.6 : 0);
      if (points >= 0.6 && points > (best?.points ?? 0)) best = { path, points };
    }
    if (!best) return setState(note, 'lost');
    const moved = replace({ path: best.path });
    await this.lookAtFile(moved, graph, setState, replace);
  }
}

function insideOf(graph: ProjectGraph, path: ProjectPath): string[] {
  return (graph.files[path]?.symbols ?? [])
    .filter((id) => !graph.symbols[id]?.parentId)
    .map(nameOfSymbol)
    .slice(0, 60);
}
function checkWords(title: string, body = ''): { title: string; body: string } {
  const text = typeof body === 'string' ? body.trim() : '';
  const name = (typeof title === 'string' ? title : '').replace(/\s+/g, ' ').trim();
  if (!name && !text) throw new AppError('note-empty', 'A note needs a few words.');
  if (text.length > BODY) {
    throw new AppError('note-too-long', 'That note is too long to keep.', 'Shorten it, or split it in two.');
  }
  if (name.length <= TITLE && name) return { title: name, body: text };
  // Only a body, or a whole story in the title: use the first words as the title.
  const all = name ? `${name}${text ? `\n\n${text}` : ''}` : text;
  const line =
    all
      .split('\n')[0]
      ?.replace(/^[#>*\-\s]+/, '')
      .trim() ?? '';
  if (line.length <= 90) return { title: line, body: all.split('\n').slice(1).join('\n').trim() };
  return { title: `${line.slice(0, 80).replace(/\s+\S*$/, '')}…`, body: all };
}
const couldNotSave = (error: unknown) =>
  error instanceof AppError
    ? error
    : new AppError(
        'notes-not-saved',
        "The note couldn't be saved.",
        'Check that the disk has room and the folder can be written to, then try again.',
      );

/** Agents are sloppy with names. Finds the function they mean, or keeps what they said for later. */
export function findTarget(
  graph: ProjectGraph,
  draft: Pick<NoteDraft, 'path' | 'symbolId'>,
): { path: ProjectPath; symbolId: SymbolId | null } {
  const asked = draft.symbolId || null;
  const hash = asked?.indexOf('#') ?? -1;
  const name = asked ? asked.slice(hash + 1).replace(/\(.*$/s, '') : null;
  let path = toProjectPath(draft.path || (asked && hash > 0 ? asked.slice(0, hash) : ''));
  if (asked && hash > 0) path = toProjectPath(asked.slice(0, hash));
  if (path === '') throw new AppError('note-no-place', 'A note has to be about a file or a function.');
  if (!graph.files[path]) {
    const lower = path.toLowerCase();
    path = Object.keys(graph.files).find((p) => p.toLowerCase() === lower) ?? path;
  }
  if (!name) return { path, symbolId: null };
  const id = makeSymbolId(path, name);
  if (graph.symbols[id]) return { path, symbolId: id };
  const last = name.split('.').at(-1);
  const all = Object.values(graph.symbols).filter((s) => s.name === last);
  const here = all.filter((s) => s.path === path);
  const one = here.length === 1 ? here[0] : !graph.files[path] && all.length === 1 ? all[0] : undefined;
  return one ? { path: one.path, symbolId: one.id } : { path, symbolId: id };
}
