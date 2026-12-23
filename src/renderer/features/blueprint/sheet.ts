/** What a sheet shares with the boxes and wires on it: what's picked, what the pointer is on. */
import { createContext, use } from 'react';
import { createStore, type StoreApi, useStore } from 'zustand';
import type { ToolKind } from '../../../shared';
import type { Atlas } from './model/atlas';
import type { SceneBox } from './model/scene';

export interface LiveMark {
  sessionId: string;
  agentId: string;
  name: string;
  color: string;
  /** For words on that color. */
  ink: string;
  doing: ToolKind;
}
export interface Hot {
  selected: string | null;
  /** More boxes picked with Shift, to put a frame around. */
  others: ReadonlySet<string>;
  hovered: string | null;
  /** The pin under the pointer: `box pin`. */
  pin: string | null;
  /** The wire under the pointer. */
  wire: string | null;
}
export interface SheetActions {
  /** Into an area, a folder or a file. */
  enter: (id: string) => void;
  select: (id: string | null) => void;
  /** To the code of a box. */
  code: (id: string) => void;
  /** Brings a box that isn't on the sheet onto it. */
  bring: (id: string) => void;
  /** Opens "4 more" on one side of a box. */
  more: (id: string, side: 'in' | 'out') => void;
}
export interface Sheet {
  hot: StoreApi<Hot>;
  actions: SheetActions;
  atlas: Atlas;
}
export const SheetContext = createContext<Sheet | null>(null);
export function useSheet(): Sheet {
  const sheet = use(SheetContext);
  if (!sheet) throw new Error('Boxes need a sheet around them.');
  return sheet;
}
export const makeHot = () =>
  createStore<Hot>(() => ({ selected: null, others: nobody, hovered: null, pin: null, wire: null }));
const nobody: ReadonlySet<string> = new Set();
/** Adds a box to the picked ones, or takes it out again. */
export function pickAnother(hot: Hot, id: string): Partial<Hot> {
  if (!hot.selected) return { selected: id };
  if (hot.selected === id) return {};
  const others = new Set(hot.others);
  if (!others.delete(id)) others.add(id);
  return { others };
}
export const allPicked = (hot: Hot): string[] =>
  hot.selected ? [hot.selected, ...hot.others] : [...hot.others];
export const useHot = <T>(pick: (hot: Hot) => T): T => useStore(useSheet().hot, pick);

/** Colors are chosen by what a thing is, the same everywhere. */
export function kindColor(kind: SceneBox['kind']): string {
  switch (kind) {
    case 'component':
      return 'var(--box-component)';
    case 'hook':
      return 'var(--box-hook)';
    case 'class':
      return 'var(--box-class)';
    case 'type':
    case 'value':
    case 'style':
      return 'var(--box-value)';
    case 'file':
    case 'folder':
    case 'area':
      return 'var(--box-file)';
    default:
      return 'var(--box-function)';
  }
}
export const isPlace = (kind: SceneBox['kind']) => kind === 'area' || kind === 'folder';
