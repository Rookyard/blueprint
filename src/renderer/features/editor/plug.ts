/** Where other features add something of theirs to the code editor: a margin, marks, a hover. */
import type { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { ReactNode } from 'react';
import type { ProjectPath } from '../../../shared';
import type { MenuItem } from '../../ui';
import { sessionOf } from './view/session';

export interface EditorPart {
  id: string;
  /** Asked once for each editor that opens. */
  make(file: { path: ProjectPath }): Extension;
  /**
   * Its own lines in the menu under the right mouse button. In the margin (line numbers and marks) only
   * these show, if there are any.
   */
  menu?(place: { path: ProjectPath; line: number; margin: boolean; view: EditorView }): MenuItem[];
}
const parts = new Map<string, EditorPart>();
const views = new Map<EditorView, ProjectPath>();

/** Call it while the feature loads, before the first editor opens. */
export const addToEditor = (part: EditorPart): void => void parts.set(part.id, part);
export const pluggedIn = (path: ProjectPath): Extension[] => [...parts.values()].map((p) => p.make({ path }));

/** What parts have to say about the place that was clicked, or where the cursor is for the menu key. */
export function pluggedMenu(
  path: ProjectPath,
  view: EditorView,
  event: { button: number; clientX: number; clientY: number; target: EventTarget | null },
): { items: MenuItem[]; margin: boolean } {
  const margin = event.target instanceof Element && event.target.closest('.cm-gutters') !== null;
  const at =
    event.button === 2
      ? view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
      : view.state.selection.main.head;
  const { number: line } = view.state.doc.lineAt(at);
  const groups = [...parts.values()].map((p) => p.menu?.({ path, line, margin, view }) ?? []);
  const items = groups
    .filter((g) => g.length > 0)
    .flatMap((g, i) => (i > 0 ? ['divider' as const, ...g] : g));
  return { items, margin };
}
/** Draws a React piece into an element that belongs to an editor. Returns how to take it away. */
export const drawIn = (view: EditorView, dom: HTMLElement, node: ReactNode): (() => void) =>
  sessionOf(view.state)?.mount(dom, node) ?? (() => {});

/** Editors that are on the screen or in a hidden tab, with the file they show. */
export const openEditors = (): Array<{ view: EditorView; path: ProjectPath }> =>
  [...views].map(([view, path]) => ({ view, path }));
export function noteEditor(view: EditorView, path: ProjectPath | null): void {
  if (path === null) views.delete(view);
  else views.set(view, path);
}
