import { expect, it } from 'vitest';
import type { ApiClient, Moment, Note } from '../../shared';
import { connectApi } from '../api';
import { startHistory, useHistory } from './history';
import { startNotes, useNotes } from './notes';

it('never shows the timeline or the notes of the project that was open before', async () => {
  const listeners: Array<[event: string, listener: (payload: unknown) => void]> = [];
  const tell = (event: string) => {
    for (const [name, listener] of listeners) if (name === event) listener({});
  };
  const pages: Array<(page: { moments: Moment[]; more: boolean }) => void> = [];
  const lists: Array<(notes: Note[]) => void> = [];
  connectApi({
    on: (event: string, listener: (payload: unknown) => void) => {
      listeners.push([event, listener]);
      return () => {};
    },
    projects: { current: async () => null },
    history: { list: () => new Promise((resolve) => pages.push(resolve)) },
    notes: { list: () => new Promise((resolve) => lists.push(resolve)) },
  } as unknown as ApiClient);
  startHistory();
  startNotes();
  tell('projects:opened');
  tell('projects:closed');
  tell('projects:opened');
  pages[1]?.({ moments: [{ id: 'b' } as Moment], more: false });
  lists[1]?.([{ id: 'b' } as Note]);
  await new Promise((r) => setTimeout(r));
  pages[0]?.({ moments: [{ id: 'a' } as Moment], more: true });
  lists[0]?.([{ id: 'a' } as Note]);
  await new Promise((r) => setTimeout(r));
  expect(useHistory.getState()).toEqual({ moments: [{ id: 'b' }], more: false, held: false });
  expect(Object.keys(useNotes.getState().notes)).toEqual(['b']);
});
