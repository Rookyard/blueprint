import type { Note } from '../../../../shared';
import { api } from '../../../api';
import { toast, toastError } from '../../../ui';

/** Gone at once, with a way back, instead of a question every time. */
export async function removeNote(note: Note): Promise<void> {
  try {
    await api.notes.remove(note.id);
    toast(`Removed “${shorten(note.title)}”.`, {
      action: { label: 'Undo', run: () => void api.notes.restore(note.id).catch(toastError) },
    });
  } catch (error) {
    toastError(error);
  }
}
export const tick = (note: Note, done: boolean): Promise<unknown> =>
  api.notes.edit(note.id, { done }).catch(toastError);
/** The person looked: the note still fits the code as it is now. */
export const stillRight = (note: Note): Promise<unknown> =>
  api.notes.edit(note.id, { path: note.path, symbolId: note.symbolId }).catch(toastError);

const shorten = (text: string) => (text.length > 44 ? `${text.slice(0, 42).trimEnd()}…` : text);
