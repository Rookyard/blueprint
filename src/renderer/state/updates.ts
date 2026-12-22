import { create } from 'zustand';
import type { UpdateState } from '../../shared';
import { api } from '../api';

export const useUpdates = create<{ update: UpdateState }>(() => ({ update: { kind: 'not-here' } }));

export function startUpdates(): void {
  api.on('updates:changed', (update) => useUpdates.setState({ update }));
  void api.updates.state().then(
    (update) => useUpdates.setState({ update }),
    () => {},
  );
}
