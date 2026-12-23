/** What the debugger remembers about each project on this computer: what ran last, and what to keep an eye on. */
import type { DebugStart } from '../../../shared';
import { useProject } from '../../state/project';

export interface Remembered {
  last?: { start: DebugStart; title: string };
  watches?: string[];
}
const keyNow = () => `debug:${useProject.getState().current?.id ?? ''}`;

export function remembered(): Remembered {
  try {
    const raw = JSON.parse(localStorage.getItem(keyNow()) ?? '{}') as Remembered | null;
    const start = raw?.last?.start;
    return {
      ...(start && typeof start === 'object' ? { last: raw.last } : {}),
      watches: Array.isArray(raw?.watches) ? raw.watches.filter((w) => typeof w === 'string') : [],
    };
  } catch {
    return {};
  }
}
export function remember(patch: Remembered): void {
  if (!useProject.getState().current) return;
  try {
    localStorage.setItem(keyNow(), JSON.stringify({ ...remembered(), ...patch }));
  } catch {
    // A full disk only means that it's asked again next time.
  }
}
