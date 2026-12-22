/** v0 of notes. Owned by the `notes` area, which adds saving and following renamed code. */
import type { Actor, Note, NoteDraft, NotesApi } from '../../shared';
import { AppError, nameOfSymbol, newId } from '../../shared';
import type { Emitter } from '../emitter';

export class NotesService implements NotesApi {
  private notes = new Map<string, Note>();
  private removed = new Map<string, Note>();
  constructor(private emitter: Emitter) {}

  async list() {
    return [...this.notes.values()];
  }
  add(draft: NoteDraft, author: Actor = { kind: 'you' }, momentId?: string, at = new Date()): Promise<Note> {
    const time = at.toISOString();
    const note: Note = {
      id: newId('n'),
      path: draft.path,
      symbolId: draft.symbolId ?? null,
      symbolName: draft.symbolId ? nameOfSymbol(draft.symbolId) : null,
      kind: draft.kind ?? 'why',
      title: draft.title,
      body: draft.body ?? '',
      author,
      createdAt: time,
      updatedAt: time,
      momentId,
      state: 'fresh',
      done: false,
    };
    return this.put(note);
  }
  private async put(note: Note) {
    this.notes.set(note.id, note);
    this.emitter.emit('notes:changed', { upserted: [note], removed: [] });
    return note;
  }
  async edit(id: string, patch: Partial<Note>) {
    const note = this.notes.get(id);
    if (!note) throw new AppError('no-note', "That note isn't there anymore.");
    return this.put({ ...note, ...patch, id, updatedAt: new Date().toISOString() });
  }
  async remove(id: string) {
    const note = this.notes.get(id);
    if (!note) return;
    this.notes.delete(id);
    this.removed.set(id, note);
    this.emitter.emit('notes:changed', { upserted: [], removed: [id] });
  }
  async restore(id: string) {
    const note = this.removed.get(id);
    if (!note) throw new AppError('no-note', "That note can't be brought back.");
    this.removed.delete(id);
    return this.put(note);
  }
}
