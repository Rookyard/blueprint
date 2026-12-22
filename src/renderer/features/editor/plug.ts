/** Where other features add something of theirs to the code editor: a margin, marks, a hover. */
import type { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { ProjectPath } from '../../../shared';

export interface EditorPart {
  id: string;
  /** Asked once for each editor that opens. */
  make(file: { path: ProjectPath }): Extension;
}
const parts = new Map<string, EditorPart>();
const views = new Map<EditorView, ProjectPath>();

/** Call it while the feature loads, before the first editor opens. */
export const addToEditor = (part: EditorPart): void => void parts.set(part.id, part);
export const pluggedIn = (path: ProjectPath): Extension[] => [...parts.values()].map((p) => p.make({ path }));

/** Editors that are on the screen or in a hidden tab, with the file they show. */
export const openEditors = (): Array<{ view: EditorView; path: ProjectPath }> =>
  [...views].map(([view, path]) => ({ view, path }));
export function noteEditor(view: EditorView, path: ProjectPath | null): void {
  if (path === null) views.delete(view);
  else views.set(view, path);
}
