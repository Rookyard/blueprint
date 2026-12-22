import { create } from 'zustand';
import type { UpdateState } from '../../shared';
import { api } from '../api';

export interface News {
  version: string;
  from: string;
  notes: string;
}
interface UpdatesState {
  update: UpdateState;
  /** What's new in this version, the first time it's open. */
  news: News | null;
  /** They read it, so nothing points to it anymore. */
  newsRead: boolean;
  /** They pressed the button to get it, so they want to see how far it is. */
  wanted: boolean;
}
export const useUpdates = create<UpdatesState>(() => ({
  update: { kind: 'not-here' },
  news: null,
  newsRead: false,
  wanted: false,
}));

export function startUpdates(): void {
  let heard = false;
  api.on('updates:changed', (update) => {
    heard = true;
    useUpdates.setState({ update });
  });
  void api.updates.state().then(
    // What was said in the meantime is newer than this answer.
    (update) => heard || useUpdates.setState({ update }),
    () => {},
  );
  void api.updates.whatsNew().then(
    (news) => useUpdates.setState({ news }),
    () => {},
  );
}
