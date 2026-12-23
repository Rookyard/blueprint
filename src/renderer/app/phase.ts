import { create } from 'zustand';

/** The app's four rooms. `workspace` needs an open project. */
export type Phase = 'opening' | 'setup' | 'home' | 'workspace';
export const usePhase = create<{
  phase: Phase;
  from: Phase | null;
  /** The project being put away on the way home, until it's closed. */
  leaving: string | null;
  /** The workspace has come up and covers the whole window. */
  covered: boolean;
}>(() => ({
  phase: 'opening',
  from: null,
  leaving: null,
  covered: false,
}));
export const enter = (phase: Phase) =>
  usePhase.setState((s) => (s.phase === phase ? s : { phase, from: s.phase, covered: false }));
