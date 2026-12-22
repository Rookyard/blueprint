import { create } from 'zustand';
import type { Note } from '../../../../shared';
import type { AboutTarget } from '../hover/controller';
import { startLayer } from '../layer-start';

export type WriteJob =
  /** Null target: the person picks what it's about in the form. */
  { target: AboutTarget | null; note?: undefined } | { note: Note; target?: undefined };

export const useWriting = create<{ job: WriteJob | null }>(() => ({ job: null }));
export const useAttaching = create<{ note: Note | null }>(() => ({ note: null }));

/** Opens the small form for a new note about something. */
export function writeNote(target: AboutTarget | null): void {
  startLayer();
  useWriting.setState({ job: { target } });
}
export function editNote(note: Note): void {
  startLayer();
  useWriting.setState({ job: { note } });
}
/** For a lost note: asks where it belongs now. */
export function attachNote(note: Note): void {
  startLayer();
  useAttaching.setState({ note });
}
