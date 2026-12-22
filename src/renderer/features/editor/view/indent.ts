/** Reads how a file is indented, and draws the thin lines that show it. */
import { getIndentUnit, indentUnit } from '@codemirror/language';
import { EditorState, type Extension, type Text } from '@codemirror/state';
import { type EditorView, layer, RectangleMarker } from '@codemirror/view';

export interface Indent {
  tabs: boolean;
  size: number;
}
/** Looks at how much each line steps in from the one before. */
export function detectIndent(doc: Text, fallback: number): Indent {
  let tabs = 0;
  let spaces = 0;
  let previous = 0;
  const steps = new Map<number, number>();
  const last = Math.min(doc.lines, 3000);
  for (const [index, text] of [...doc.iterLines(1, last + 1)].entries()) {
    if (index > last || text.trim() === '') continue;
    if (text.startsWith('\t')) {
      tabs++;
      continue;
    }
    const width = text.length - text.trimStart().length;
    // The stars of a block comment sit one space in and say nothing about the file.
    if (/^\s*\*/.test(text)) continue;
    if (width > 0) spaces++;
    const step = width - previous;
    if (step > 1 && step <= 8) steps.set(step, (steps.get(step) ?? 0) + 1);
    previous = width;
  }
  if (tabs > spaces) return { tabs: true, size: fallback };
  let best = 0;
  let size = fallback;
  for (const [step, count] of steps) {
    if (count > best || (count === best && step < size)) {
      best = count;
      size = step;
    }
  }
  return { tabs: false, size: best > 0 ? size : fallback };
}
export const indentation = (indent: Indent): Extension => [
  indentUnit.of(indent.tabs ? '\t' : ' '.repeat(indent.size)),
  EditorState.tabSize.of(indent.size),
];

/** Columns before the first letter. Null for a blank line. */
export function columnsIn(text: string, tabSize: number): number | null {
  let columns = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 32) columns++;
    else if (code === 9) columns += tabSize - (columns % tabSize);
    else return columns;
  }
  return null;
}

interface Guide {
  level: number;
  from: number;
  to: number;
}
/** Runs of lines that share a guide. `columns` holds one number per line, null when blank. */
export function guidesFor(columns: Array<number | null>, unit: number): Guide[] {
  const depth = columns.map((c) => (c === null ? null : Math.ceil(c / unit)));
  // A blank line carries on the guides of the lines around it.
  for (let i = 0; i < depth.length; i++) {
    if (depth[i] !== null) continue;
    let next = i;
    while (next < depth.length && depth[next] === null) next++;
    const above = i > 0 ? (depth[i - 1] ?? 0) : 0;
    const below = depth[next] ?? 0;
    const value = Math.min(above, below);
    for (let j = i; j < next; j++) depth[j] = value;
  }
  const guides: Guide[] = [];
  const open: Array<number> = [];
  for (let i = 0; i <= depth.length; i++) {
    const now = depth[i] ?? 0;
    while (open.length > now) guides.push({ level: open.length - 1, from: open.pop()!, to: i - 1 });
    while (open.length < now) open.push(i);
  }
  return guides;
}

function markers(view: EditorView) {
  const { state } = view;
  const unit = getIndentUnit(state);
  const { from, to } = view.viewport;
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to).number;
  const columns: Array<number | null> = [];
  for (let n = first; n <= last; n++) columns.push(columnsIn(state.doc.line(n).text, state.tabSize));
  const scroller = view.scrollDOM.getBoundingClientRect();
  const content = view.contentDOM.getBoundingClientRect();
  const line = view.contentDOM.querySelector('.cm-line');
  const padding = line ? Number.parseFloat(getComputedStyle(line).paddingLeft) : 0;
  const left = (content.left - scroller.left) / view.scaleX + view.scrollDOM.scrollLeft + padding;
  const top = (view.documentTop - scroller.top) / view.scaleY + view.scrollDOM.scrollTop;
  const here = state.doc.lineAt(state.selection.main.head).number - first;
  const guides = guidesFor(columns, unit);
  const own = guides
    .filter((g) => g.from <= here && here <= g.to)
    .reduce((deepest, g) => Math.max(deepest, g.level), -1);
  return guides.map((guide) => {
    const start = view.lineBlockAt(state.doc.line(first + guide.from).from);
    const end = view.lineBlockAt(state.doc.line(first + guide.to).from);
    const active = guide.level === own && guide.from <= here && here <= guide.to;
    return new RectangleMarker(
      active ? 'cm-guide cm-guide-here' : 'cm-guide',
      Math.round(left + guide.level * unit * view.defaultCharacterWidth),
      top + start.top,
      1,
      end.bottom - start.top,
    );
  });
}
export const indentGuides: Extension = layer({
  above: false,
  class: 'cm-guides',
  update: (update) =>
    update.docChanged || update.viewportChanged || update.selectionSet || update.geometryChanged,
  markers,
});
