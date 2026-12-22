/**
 * One open file. Every pane that shows it shares this: the text, the undo history and what's saved.
 *
 * The rules it lives by:
 *   - Nothing the person typed is ever dropped. Not by a save, not by an agent, not by a crash.
 *   - When someone else changes the file and there's nothing unsaved here, the new version simply appears.
 *   - When both changed it, the two are brought together. If they touched the same lines, the person picks.
 */
import { history, isolateHistory, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import {
  Annotation,
  type ChangeSet,
  EditorState,
  StateEffect,
  Text,
  Transaction,
  type TransactionSpec,
} from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { create } from 'zustand';
import type { Actor, FileContent, ProjectPath } from '../../../../shared';
import { AppError } from '../../../../shared';
import { api } from '../../../api';
import { useProject } from '../../../state/project';
import { settingsNow } from '../../../state/settings';
import { toastError } from '../../../ui';
import { type Draft, drafts } from './drafts';
import { type Edit, editsBetween, type Merge, mergeThree } from './merge';

export interface BufferInfo {
  status: 'reading' | 'ready' | 'not-text' | 'missing' | 'failed';
  reason?: 'binary' | 'too-big';
  picture?: string;
  problem?: string;
  size: number;
  readonly: boolean;
  eol: 'lf' | 'crlf';
  dirty: boolean;
  saving: boolean;
  /** Someone changed the same lines as the person. Saving waits until that's settled. */
  clash: { theirs: string; hash: string; actor: Actor; at: string } | null;
  /** The file was removed from the project while it was open here. */
  gone: Actor | null;
  /** It has another name now. Unsaved text went along. */
  movedTo: ProjectPath | null;
  /** Unsaved text from an earlier time was put back. */
  restored: { at: string } | null;
}
const fresh: BufferInfo = {
  status: 'reading',
  size: 0,
  readonly: false,
  eol: 'lf',
  dirty: false,
  saving: false,
  clash: null,
  gone: null,
  movedTo: null,
  restored: null,
};
export const useBuffers = create<Record<ProjectPath, BufferInfo>>(() => ({}));
export const useBufferInfo = (path: ProjectPath): BufferInfo => useBuffers((s) => s[path]) ?? fresh;

/** Set on changes that came from the buffer, so a view doesn't send them back. */
export const fromBuffer = Annotation.define<true>();
/** Someone else changed these parts. The editor marks them for a while. */
export const changedByOther = StateEffect.define<{ actor: Actor; at: number; edits: Edit[] }>();

export type SaveOutcome = 'saved' | 'clash' | 'gone' | 'failed';

const DRAFT_AFTER = 300;
/** Someone who types without a pause still never has more than this to lose. */
const DRAFT_AT_LEAST = 1500;
const TELL_HELPERS_AFTER = 180;
const AUTOSAVE_AFTER = 900;
const HISTORY = [history({ newGroupDelay: 500 }), EditorState.allowMultipleSelections.of(true)];
const toDoc = (text: string) => Text.of(text.split('\n'));

/** Text above can grow or shrink while the person reads on: the line they're at stays where it is. */
function holdStill(view: EditorView, changes: ChangeSet): () => void {
  const { scrollDOM } = view;
  const { scrollTop, clientHeight } = scrollDOM;
  if (clientHeight === 0) return () => {};
  const cursor = view.lineBlockAt(view.state.selection.main.head);
  const inSight = cursor.top >= scrollTop && cursor.bottom <= scrollTop + clientHeight;
  const line = inSight && view.hasFocus ? cursor : view.lineBlockAtHeight(scrollTop + 1);
  // The first line of the file stays on top when text goes in above it and nobody is anywhere else.
  if (line.from === 0 && !view.hasFocus) return () => {};
  const offset = line.top - scrollTop;
  return () => {
    const now = view.lineBlockAt(changes.mapPos(line.from, 1)).top - scrollDOM.scrollTop;
    if (Math.abs(now - offset) > 0.5) scrollDOM.scrollTop += now - offset;
  };
}

export class Buffer {
  private state = EditorState.create({ extensions: HISTORY });
  private saved = Text.empty;
  private savedHash: string | null = null;
  private views = new Set<EditorView>();
  private turn: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private told: Text | null = null;
  /** When the typing that isn't kept anywhere yet began. */
  private notKept: number | null = null;
  private closed = false;
  readonly opened: Promise<void>;

  constructor(
    readonly path: ProjectPath,
    readonly projectId: string,
  ) {
    this.tell(fresh);
    this.opened = this.inTurn(() => this.open());
  }

  get info(): BufferInfo {
    return useBuffers.getState()[this.path] ?? fresh;
  }
  get doc(): Text {
    return this.state.doc;
  }
  get text(): string {
    return this.state.doc.toString();
  }
  get savedText(): string {
    return this.saved.toString();
  }
  get dirty(): boolean {
    return !this.state.doc.eq(this.saved);
  }
  /** Another project can have a file with the same name, and it must never get this text. */
  private get isHere(): boolean {
    return !this.closed && currentProjectId() === this.projectId;
  }
  private tell(patch: Partial<BufferInfo>) {
    if (this.closed) return;
    const now = useBuffers.getState()[this.path] ?? fresh;
    if (Object.entries(patch).every(([key, value]) => now[key as keyof BufferInfo] === value)) {
      if (useBuffers.getState()[this.path]) return;
    }
    useBuffers.setState({ [this.path]: { ...now, ...patch } });
  }
  /** Reads, saves and news from the disk happen one after the other, never across each other. */
  private inTurn<T>(job: () => Promise<T>): Promise<T> {
    const next = this.turn.then(job, job);
    this.turn = next.catch(() => {});
    return next;
  }

  // Opening

  private async open(): Promise<void> {
    const draft = await drafts.store.read(this.projectId, this.path).catch(() => null);
    let file: FileContent | null = null;
    try {
      file = await api.files.read(this.path);
    } catch (error) {
      if (!(error instanceof AppError && error.code === 'no-file')) {
        this.tell({ status: 'failed', problem: error instanceof Error ? error.message : String(error) });
        return;
      }
    }
    if (!file) {
      if (draft) this.restore(draft, null);
      else this.tell({ status: 'missing' });
      return;
    }
    if (file.text === null) {
      this.tell({ status: 'not-text', reason: file.reason, size: file.size, picture: file.picture });
      return;
    }
    this.start(file.text, file);
    if (draft && draft.text !== file.text) this.restore(draft, file);
    else if (draft) void drafts.store.remove(this.projectId, this.path).catch(() => {});
  }
  private start(text: string, file: FileContent) {
    this.saved = toDoc(text);
    this.savedHash = file.hash;
    this.state = EditorState.create({ doc: this.saved, extensions: HISTORY });
    this.showAll();
    this.tell({
      status: 'ready',
      size: file.size,
      readonly: file.readonly,
      eol: file.eol,
      reason: undefined,
      problem: undefined,
      picture: undefined,
      dirty: false,
      gone: null,
      clash: null,
    });
  }
  /** Puts unsaved text back. It counts as an edit, so undo leads to the saved version. */
  private restore(draft: Draft, file: FileContent | null) {
    if (!file) {
      this.saved = Text.empty;
      this.savedHash = null;
      this.state = EditorState.create({ extensions: HISTORY });
      this.showAll();
      this.tell({ status: 'ready', gone: { kind: 'outside' } });
      this.edit(editsBetween('', draft.text), 'restore');
    } else if (draft.baseHash === file.hash || draft.baseText === file.text) {
      this.edit(editsBetween(this.text, draft.text), 'restore');
    } else {
      // The file moved on since. Start from what the edits were made on, then bring both together.
      this.saved = toDoc(draft.baseText);
      this.savedHash = draft.baseHash;
      this.state = EditorState.create({ doc: this.saved, extensions: HISTORY });
      this.showAll();
      this.edit(editsBetween(draft.baseText, draft.text), 'restore');
      this.takeIn(file, { kind: 'outside' });
    }
    this.tell({
      restored: !draft.moving && (this.dirty || this.info.clash) ? { at: draft.at } : null,
    });
  }

  // Views

  /** What a view needs to begin with. */
  get startingDoc(): Text {
    return this.state.doc;
  }
  attach(view: EditorView): () => void {
    this.views.add(view);
    if (!view.state.doc.eq(this.state.doc)) this.show(view);
    return () => this.views.delete(view);
  }
  private show(view: EditorView) {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: this.state.doc },
      annotations: [fromBuffer.of(true), Transaction.addToHistory.of(false)],
      filter: false,
    });
  }
  private showAll() {
    for (const view of this.views) if (!view.state.doc.eq(this.state.doc)) this.show(view);
  }
  /** Every view sends its transactions through here, so all panes and the undo history agree. */
  dispatch(transactions: readonly Transaction[], view: EditorView) {
    view.update(transactions);
    let changed = false;
    for (const tr of transactions) {
      if (!tr.docChanged || tr.annotation(fromBuffer)) continue;
      changed = true;
      // Undo should bring the cursor back to where it was in this view.
      if (!this.state.selection.eq(tr.startState.selection)) {
        this.state = this.state.update({ selection: tr.startState.selection }).state;
      }
      const kind = tr.annotation(Transaction.userEvent);
      const isolate = tr.annotation(isolateHistory);
      this.state = this.state.update({
        changes: tr.changes,
        selection: tr.newSelection,
        annotations: [
          ...(kind ? [Transaction.userEvent.of(kind)] : []),
          ...(isolate ? [isolateHistory.of(isolate)] : []),
        ],
      }).state;
      for (const other of this.views) {
        if (other !== view) {
          other.dispatch({ changes: tr.changes, annotations: fromBuffer.of(true), filter: false });
        }
      }
    }
    if (changed) this.changed();
  }
  private spread(tr: Transaction, active: EditorView | null, extra: TransactionSpec = {}) {
    this.state = tr.state;
    for (const view of this.views) {
      view.dispatch({
        ...extra,
        changes: tr.changes,
        selection: view === active ? tr.newSelection : undefined,
        scrollIntoView: view === active,
        annotations: fromBuffer.of(true),
        filter: false,
      });
    }
    this.changed();
  }
  undo(view: EditorView): boolean {
    return !view.state.readOnly && undo({ state: this.state, dispatch: (tr) => this.spread(tr, view) });
  }
  redo(view: EditorView): boolean {
    return !view.state.readOnly && redo({ state: this.state, dispatch: (tr) => this.spread(tr, view) });
  }
  get canUndo() {
    return undoDepth(this.state) > 0;
  }
  get canRedo() {
    return redoDepth(this.state) > 0;
  }
  /** Changes the text as the person, with one step of undo. */
  edit(edits: Edit[], kind = 'input') {
    if (edits.length === 0) return;
    const tr = this.state.update({
      changes: edits,
      annotations: [Transaction.userEvent.of(kind), isolateHistory.of('full')],
    });
    this.spread(tr, null);
  }
  /** Changes the text on behalf of someone else. The person's own undo steps skip over it. */
  private follow(text: string, actor: Actor) {
    const edits = editsBetween(this.text, text);
    if (edits.length === 0) return;
    const tr = this.state.update({ changes: edits, annotations: Transaction.addToHistory.of(false) });
    const back = [...this.views].map((view) => holdStill(view, tr.changes));
    this.spread(tr, null, { effects: changedByOther.of({ actor, at: Date.now(), edits }) });
    for (const restore of back) restore();
  }

  /** Called after every change to the text, whoever made it. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private changed() {
    for (const listener of this.listeners) listener();
    if (this.info.clash && !this.dirty) {
      // The person undid their side, so there's nothing left to settle.
      const { theirs, hash, actor } = this.info.clash;
      this.saved = toDoc(theirs);
      this.savedHash = hash;
      this.tell({ clash: null });
      this.follow(theirs, actor);
      return;
    }
    const { dirty } = this;
    this.tell({ dirty, ...(dirty ? {} : { restored: null }) });
    if (this.info.clash) this.later('clash', 400, () => this.tryAgain());
    this.notKept ??= Date.now();
    const wait = Math.min(DRAFT_AFTER, this.notKept + DRAFT_AT_LEAST - Date.now());
    this.later('draft', Math.max(0, wait), () => void this.keepDraft());
    this.later('helpers', TELL_HELPERS_AFTER, () => void this.tellHelpers());
    if (dirty && settingsNow().editor.autosave) this.later('autosave', AUTOSAVE_AFTER, () => this.autosave());
  }
  private later(name: string, delay: number, job: () => void) {
    clearTimeout(this.timers.get(name));
    this.timers.set(
      name,
      setTimeout(() => {
        this.timers.delete(name);
        if (!this.closed) job();
      }, delay),
    );
  }

  // Drafts and language helpers

  /** Writes unsaved text down now, without waiting for a pause in the typing. */
  async keepDraft(): Promise<void> {
    if (this.info.status !== 'ready' || this.info.movedTo) return;
    this.notKept = null;
    try {
      if (!this.dirty && !this.info.clash) await drafts.store.remove(this.projectId, this.path);
      else {
        await drafts.store.write({
          projectId: this.projectId,
          path: this.path,
          text: this.text,
          baseText: this.savedText,
          baseHash: this.savedHash,
          at: new Date().toISOString(),
        });
      }
    } catch (error) {
      console.error("Couldn't keep a copy of unsaved text", error);
    }
  }
  /** The file has another name. What isn't saved goes with it and is there when it's opened. */
  moveTo(path: ProjectPath) {
    if (this.info.movedTo) return;
    if (this.dirty && this.info.status === 'ready') {
      const draft = { projectId: this.projectId, path, text: this.text, at: new Date().toISOString() };
      void drafts.store
        .write({ ...draft, baseText: this.savedText, baseHash: this.savedHash, moving: true })
        .then(() => drafts.store.remove(this.projectId, this.path))
        .catch(() => {});
    }
    this.tell({ movedTo: path });
  }
  /** Lets hover, completions and problems see the text as it is right now. */
  async tellHelpers(): Promise<void> {
    clearTimeout(this.timers.get('helpers'));
    const doc = this.dirty ? this.state.doc : null;
    if (doc === this.told) return;
    this.told = doc;
    await api.graph.setDraft(this.path, doc ? doc.toString() : null).catch(() => {});
  }

  // Saving

  private autosave() {
    const { clash, gone, readonly } = this.info;
    if (!clash && !gone && !readonly && this.dirty) void this.save('auto').catch(toastError);
  }
  save(how: 'asked' | 'auto' = 'asked'): Promise<SaveOutcome> {
    return this.inTurn(() => this.write(how));
  }
  private async write(how: 'asked' | 'auto'): Promise<SaveOutcome> {
    if (this.info.status !== 'ready' || !this.isHere) return 'failed';
    this.tryAgain();
    if (this.info.clash) return 'clash';
    if (!this.dirty && !this.info.gone) return 'saved';
    this.tell({ saving: true });
    try {
      // An agent can write between reading and saving more than once. Each time, take that in and go again.
      for (let tries = 0; tries < 8; tries++) {
        if (!this.isHere) return 'failed';
        const { doc } = this.state;
        const reply = await api.files.save({
          path: this.path,
          text: doc.toString(),
          baseHash: this.info.gone ? null : this.savedHash,
          eol: this.info.eol,
        });
        if (reply.ok) {
          this.saved = doc;
          this.savedHash = reply.hash;
          this.tell({ dirty: this.dirty, gone: null, restored: null });
          await this.keepDraft();
          void this.tellHelpers();
          return 'saved';
        }
        const file = await this.look();
        if (!this.isHere) return 'failed';
        if (!file) {
          this.tell({ gone: this.info.gone ?? { kind: 'outside' } });
          if (how === 'auto') return 'gone';
          continue;
        }
        this.takeIn(file, { kind: 'outside' });
        if (this.info.clash) return 'clash';
        if (this.info.status !== 'ready') return 'failed';
      }
      throw new AppError(
        'busy-file',
        "This file keeps changing, so it couldn't be saved yet.",
        'Your text is safe here. Try again when the agent is done with it.',
      );
    } finally {
      this.tell({ saving: false });
    }
  }

  // News from the disk

  /** Null when the file isn't there. */
  private async look(): Promise<FileContent | null> {
    try {
      return await api.files.read(this.path);
    } catch (error) {
      if (error instanceof AppError && error.code === 'no-file') return null;
      throw error;
    }
  }
  /** Call when something on disk may have changed. */
  refresh(actor: Actor): Promise<void> {
    return this.inTurn(async () => {
      if (!this.isHere) return;
      const file = await this.look().catch(() => undefined);
      if (file === undefined || !this.isHere) return;
      if (this.info.status !== 'ready') {
        if (file) await this.open();
        return;
      }
      if (file === null) {
        if (!this.info.gone) this.tell({ gone: actor, clash: null });
        return;
      }
      if (file.hash === this.savedHash) {
        this.tell({ gone: null });
        return;
      }
      if (this.info.clash?.hash === file.hash) return;
      this.takeIn(file, actor);
    });
  }
  private takeIn(file: FileContent, actor: Actor) {
    this.tell({ gone: null });
    if (file.text === null) {
      if (this.dirty) this.tell({ gone: actor });
      else {
        this.tell({ status: 'not-text', reason: file.reason, size: file.size, picture: file.picture });
      }
      return;
    }
    const theirs = file.text;
    const merge = mergeThree(this.text, this.savedText, theirs);
    if (merge.text === null) {
      this.tell({ clash: { theirs, hash: file.hash, actor, at: new Date().toISOString() } });
      this.later('draft', DRAFT_AFTER, () => void this.keepDraft());
      return;
    }
    this.saved = toDoc(theirs);
    this.savedHash = file.hash;
    this.tell({ clash: null, eol: file.eol, readonly: file.readonly, size: file.size });
    this.follow(merge.text, actor);
    this.changed();
  }

  /** The person may have settled it by hand, by typing. Then both go together after all. */
  private tryAgain() {
    const merge = this.compare();
    if (merge?.text != null) this.settle(merge.text);
  }
  /** Both versions, piece by piece, for the person to choose from. */
  compare(): Merge | null {
    const { clash } = this.info;
    return clash ? mergeThree(this.text, this.savedText, clash.theirs) : null;
  }
  /** The person chose. One undo step, on top of the other version. */
  settle(text: string) {
    const { clash } = this.info;
    if (!clash) return;
    this.saved = toDoc(clash.theirs);
    this.savedHash = clash.hash;
    this.tell({ clash: null });
    this.edit(editsBetween(this.text, text), 'settle');
    this.changed();
  }
  /** Back to the saved version. One undo step brings the text back. */
  discard() {
    const { clash } = this.info;
    if (clash) this.settle(clash.theirs);
    else this.edit(editsBetween(this.text, this.savedText), 'discard');
    this.tell({ restored: null });
    void this.keepDraft();
  }
  keepRestored() {
    this.tell({ restored: null });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    if (this.timers.has('draft') || this.dirty) await this.keepDraft();
    this.closed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    const { [this.path]: _gone, ...rest } = useBuffers.getState();
    useBuffers.setState(rest, true);
    if (this.told) void api.graph.setDraft(this.path, null).catch(() => {});
  }
}

export const currentProjectId = () => useProject.getState().current?.id ?? 'none';
