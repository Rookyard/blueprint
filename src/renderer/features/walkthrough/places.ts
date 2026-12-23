/** Finds the things on the screen that the walkthrough points at. Null when they aren't showing. */
import type { ProjectPath, SymbolId, SymbolNode } from '../../../shared';
import { pathOfSymbol } from '../../../shared';
import { useGraph } from '../../state/graph';
import { useWorkspace } from '../../workspace/store';
import { openEditors } from '../editor/public';
import { type Box, clipped } from './place';

export const boxOf = (element: Element): Box => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
};
/** What of it can be seen: not in a hidden panel, not scrolled out of the view it's in. */
export function seen(element: Element | null | undefined): Box | null {
  if (!element?.isConnected || element.getClientRects().length === 0) return null;
  const frame = element.closest('[data-view], [data-part]');
  const box = boxOf(element);
  return frame && frame !== element ? clipped(box, boxOf(frame)) : box;
}
const inPage = (selector: string) => document.querySelector(selector);
export const seenAt = (selector: string): Box | null => seen(inPage(selector));

/** The tab of this kind that's in front, on either side. */
export function frontTab(type: string) {
  const { panes, tabs } = useWorkspace.getState();
  for (const pane of panes) {
    const tab = pane.active ? tabs[pane.active] : undefined;
    if (tab?.type === type) return tab;
  }
  return undefined;
}
export function frontView(type: string): Element | null {
  const tab = frontTab(type);
  return tab ? inPage(`[data-view="${CSS.escape(tab.id)}"]`) : null;
}

export interface Way {
  id: string;
  /** `it`: the function's own box. `row`: its name in the box of its file. `around`: something it's in. */
  kind: 'it' | 'row' | 'around';
  element: Element;
}
/** The boxes around a function, from the inside out. */
export function around(id: SymbolId): string[] {
  const path = pathOfSymbol(id);
  const area = useGraph.getState().graph.areas.find((a) => a.files.includes(path));
  const folders: string[] = [];
  for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) {
    folders.push(`folder:${path.slice(0, cut)}`);
  }
  return [path, ...folders, ...(area ? [area.id] : [])];
}
/**
 * Where to click on the blueprint to come closer to a function. `first` begins with what's furthest
 * out, for the first look at a project.
 */
export function wayTo(id: SymbolId, first = false): Way | null {
  const view = frontView('blueprint');
  if (!view) return null;
  const find = (name: string, value: string) => {
    const element = view.querySelector(`[${name}="${CSS.escape(value)}"]`);
    return element && seen(element) ? element : null;
  };
  const inside: Way[] = [];
  const own = find('data-box', id);
  if (own) inside.push({ id, kind: 'it', element: own });
  const row = find('data-tour-row', id);
  if (row) inside.push({ id, kind: 'row', element: row });
  const outside: Way[] = [];
  for (const one of around(id)) {
    const element = find('data-box', one) ?? find('data-tour-row', one);
    if (element) outside.push({ id: one, kind: 'around', element });
  }
  return (first ? (outside.at(-1) ?? inside[0]) : (inside[0] ?? outside[0])) ?? null;
}

/** The files in the areas that are on the sheet, and not just a sliver of them. Null when none is. */
export function filesInSight(): ReadonlySet<ProjectPath> | null {
  const view = frontView('blueprint');
  if (!view) return null;
  const areas = useGraph.getState().graph.areas.filter(({ id }) => {
    const element = view.querySelector(`[data-box="${CSS.escape(id)}"]`);
    const part = seen(element);
    if (!element || !part) return false;
    const { width, height } = boxOf(element);
    return part.width * part.height > 0.6 * width * height;
  });
  return areas.length > 0 ? new Set(areas.flatMap((a) => a.files)) : null;
}

const editorOf = (path: ProjectPath) => {
  const front = frontView('editor');
  const all = openEditors().filter((e) => e.path === path);
  return all.find((e) => front?.contains(e.view.dom)) ?? null;
};
/** A function's name in its code. */
export function nameInCode(symbol: SymbolNode): Box | null {
  const editor = editorOf(symbol.path);
  if (!editor) return null;
  const { view } = editor;
  const { doc } = view.state;
  const { line, column } = symbol.nameRange.start;
  const word = symbol.name.split('.').at(-1) ?? symbol.name;
  let at = line <= doc.lines ? doc.line(line).from + column : -1;
  // Typed above it since: look for the name instead.
  if (at < 0 || doc.sliceString(at, at + word.length) !== word) at = doc.toString().indexOf(word);
  if (at < 0) return null;
  const from = view.coordsAtPos(at, 1);
  const to = view.coordsAtPos(at + word.length, -1);
  if (!from || !to || to.right <= from.left) return null;
  const box = { left: from.left, top: from.top, width: to.right - from.left, height: from.bottom - from.top };
  return clipped(box, boxOf(view.scrollDOM));
}
const ROOM = 6;
/** The margin beside a line. */
export function marginAt(path: ProjectPath, line: number): Box | null {
  const editor = editorOf(path);
  if (!editor || line > editor.view.state.doc.lines) return null;
  const { view } = editor;
  const margins = view.dom.querySelector('.cm-gutters');
  const at = view.coordsAtPos(view.state.doc.line(line).from, 1);
  if (!margins || !at) return null;
  // The corners around it stay inside the editor.
  const left = boxOf(margins).left + ROOM;
  const width = boxOf(margins).width - 2 * ROOM;
  return clipped({ left, width, top: at.top, height: at.bottom - at.top }, boxOf(view.scrollDOM));
}
/** The first line in a function that does something. */
export function firstStep(symbol: SymbolNode): number | null {
  const doc = editorOf(symbol.path)?.view.state.doc;
  if (!doc) return null;
  const last = Math.min(symbol.range.end.line, doc.lines);
  let inside = false;
  for (let line = symbol.nameRange.start.line; line <= last; line++) {
    const text = doc.line(line).text.trim();
    if (!inside) inside = /[{:]$/.test(text);
    else if (/\w/.test(text) && !/^(\/\/|\/?\*|#|["'`]{3})/.test(text)) return line;
  }
  return null;
}

/** Roughly everything people look at or press, so the note can stay off it. */
const BUSY =
  '[data-box], button, input, textarea, h2, h3, p, li, [role="treeitem"], [role="option"], [data-part="messages"] > *, [data-about-card], [data-about-shown]';
export function busyPlaces(note: Element | null): Box[] {
  const found: Box[] = [];
  for (const element of document.querySelectorAll(BUSY)) {
    if (note?.contains(element)) continue;
    const box = seen(element);
    if (box) found.push(box);
  }
  const words = document.createRange();
  for (const line of document.querySelectorAll('.cm-content .cm-line')) {
    if (!line.firstChild) continue;
    words.selectNodeContents(line);
    const { left, top, width, height } = words.getBoundingClientRect();
    if (width > 0) found.push({ left, top, width, height });
  }
  return found;
}
