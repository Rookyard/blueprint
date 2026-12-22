import { create } from 'zustand';

/** The command box. `text` is what it starts with: `>` for commands, `@` for this file, `:` for a line. */
export const useCommandBox = create<{
  open: boolean;
  text: string;
  /** Goes up each time it's asked for, so pressing the keys again starts over. */
  asked: number;
  show: (text: string) => void;
  hide: () => void;
}>((set) => ({
  open: false,
  text: '',
  asked: 0,
  show: (text) => set((s) => ({ open: true, text, asked: s.asked + 1 })),
  hide: () => set({ open: false }),
}));
