import { create } from 'zustand';

/** The app's four rooms. `workspace` needs an open project. */
export type Phase = 'opening' | 'setup' | 'home' | 'workspace';
export const usePhase = create<{ phase: Phase; from: Phase | null }>(() => ({
  phase: 'opening',
  from: null,
}));
export const enter = (phase: Phase) =>
  usePhase.setState((s) => (s.phase === phase ? s : { phase, from: s.phase }));
