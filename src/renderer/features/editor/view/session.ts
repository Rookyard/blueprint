/** Everything about one editor on screen: its file, its view and what's open around it. */
import { type EditorState, Facet } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { ReactNode } from 'react';
import { createStore, type StoreApi } from 'zustand';
import type { Diagnostic, Location, ProjectPath, SymbolId } from '../../../../shared';
import type { Buffer } from '../buffers';

export interface Mounted {
  id: number;
  dom: HTMLElement;
  node: ReactNode;
}
export interface SessionUi {
  /** What the strip at the top shows in place of the path. */
  bar: null | 'find' | 'replace' | 'line';
  /** Goes up when the bar is asked for again, so it takes the keyboard back. */
  barCount: number;
  comparing: boolean;
  /** Markdown shown as a page. */
  reading: boolean;
  problems: Diagnostic[];
  problemsOpen: boolean;
  cursor: { line: number; column: number; selected: number; carets: number };
  /** The function the cursor is in, and the ones around it, from the outside in. */
  inside: SymbolId[];
  /** A change by someone else that isn't in view. */
  elsewhere: { line: number; places: number; color: string; name: string } | null;
  peek: {
    title: string;
    places: Location[];
    at: number;
    /** The places come from the saved files and not from unsaved text. */
    saved?: boolean;
  } | null;
  /** Small React pieces that live inside the editor's own DOM. */
  mounted: Mounted[];
}
const start: SessionUi = {
  bar: null,
  barCount: 0,
  comparing: false,
  reading: false,
  problems: [],
  problemsOpen: false,
  cursor: { line: 1, column: 0, selected: 0, carets: 1 },
  inside: [],
  elsewhere: null,
  peek: null,
  mounted: [],
};

let counter = 0;
export class Session {
  readonly ui: StoreApi<SessionUi> = createStore<SessionUi>(() => start);
  view: EditorView | null = null;

  constructor(
    readonly path: ProjectPath,
    readonly buffer: Buffer,
    readonly tabId: string | null,
  ) {}

  set(patch: Partial<SessionUi>) {
    const now = this.ui.getState();
    if (Object.entries(patch).some(([key, value]) => now[key as keyof SessionUi] !== value)) {
      this.ui.setState(patch);
    }
  }
  openBar(bar: NonNullable<SessionUi['bar']>) {
    this.ui.setState((s) => ({ bar, barCount: s.barCount + 1 }));
  }
  /** Draws a React piece into an element the editor owns. Returns how to take it away. */
  mount(dom: HTMLElement, node: ReactNode): () => void {
    const id = ++counter;
    this.ui.setState((s) => ({ mounted: [...s.mounted, { id, dom, node }] }));
    // The editor takes elements away in the middle of its own update, so React follows right after.
    return () =>
      queueMicrotask(() => this.ui.setState((s) => ({ mounted: s.mounted.filter((m) => m.id !== id) })));
  }
}
export const sessionFacet = Facet.define<Session, Session | null>({ combine: (list) => list[0] ?? null });
export const sessionOf = (state: EditorState): Session | null => state.facet(sessionFacet);
