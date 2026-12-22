import { useMemo } from 'react';
import { create } from 'zustand';
import type { Note, ProjectPath, SymbolId } from '../../shared';
import { api } from '../api';

export const useNotes = create<{ notes: Record<string, Note> }>(() => ({ notes: {} }));

const newest = (a: Note, b: Note) => b.updatedAt.localeCompare(a.updatedAt);
export function useNotesFor(target: { symbolId?: SymbolId; path?: ProjectPath }): Note[] {
  const notes = useNotes((s) => s.notes);
  const { symbolId, path } = target;
  return useMemo(
    () =>
      Object.values(notes)
        .filter((n) => (symbolId ? n.symbolId === symbolId : path ? n.path === path : false))
        .sort(newest),
    [notes, symbolId, path],
  );
}
/** Goes up with every project, so a late answer about the one before is dropped. */
let asked = 0;
async function reload() {
  const mine = ++asked;
  const list = await api.notes.list();
  if (mine === asked) useNotes.setState({ notes: Object.fromEntries(list.map((n) => [n.id, n])) });
}
export function startNotes(): void {
  api.on('notes:changed', ({ upserted, removed }) => {
    useNotes.setState((s) => {
      const notes = { ...s.notes };
      for (const id of removed) delete notes[id];
      for (const note of upserted) notes[note.id] = note;
      return { notes };
    });
  });
  api.on('projects:opened', () => void reload());
  api.on('projects:closed', () => {
    asked++;
    useNotes.setState({ notes: {} });
  });
  void api.projects.current().then((project) => (project ? reload() : undefined));
}
