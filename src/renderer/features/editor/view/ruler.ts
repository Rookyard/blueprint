/** Small marks over the scroll bar: where agents changed something, where problems and notes are. */
import { getSearchQuery, searchPanelOpen } from '@codemirror/search';
import type { EditorState, Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { changesField, colorOf } from './changes';
import { notedPlaces } from './margins';
import { problemsField } from './problems';

interface Mark {
  from: number;
  to: number;
  color: string;
  /** Changes sit on the left half and everything else on the right, so they never hide each other. */
  side: 'left' | 'right';
}
const MOST_MATCHES = 400;

export function rulerMarks(state: EditorState): Mark[] {
  const marks: Mark[] = [];
  for (const change of state.field(changesField, false)?.marks ?? []) {
    marks.push({ from: change.from, to: change.to, color: colorOf(change.actor), side: 'left' });
  }
  for (const position of notedPlaces(state)) {
    marks.push({ from: position, to: position, color: 'var(--ink-3)', side: 'right' });
  }
  if (searchPanelOpen(state)) {
    const query = getSearchQuery(state);
    if (query.valid && query.search) {
      const cursor = query.getCursor(state);
      for (let step = cursor.next(), n = 0; !step.done && n < MOST_MATCHES; step = cursor.next(), n++) {
        marks.push({ ...step.value, color: 'var(--changed)', side: 'right' });
      }
    }
  }
  for (const { problem, from, to } of state.field(problemsField, false) ?? []) {
    if (problem.severity === 'hint') continue;
    const color = problem.severity === 'error' ? 'var(--removed)' : 'var(--changed)';
    marks.push({ from, to, color, side: 'right' });
  }
  return marks;
}

export const ruler: Extension = [
  ViewPlugin.fromClass(
    class {
      private box = document.createElement('div');
      private timer: ReturnType<typeof setTimeout> | undefined;
      private now = '';

      constructor(private view: EditorView) {
        this.box.className = 'cm-ruler';
        this.box.setAttribute('aria-hidden', 'true');
        view.dom.append(this.box);
        this.plan(0);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.geometryChanged) this.plan(120);
        else if (update.transactions.some((tr) => tr.effects.length > 0)) this.plan(16);
      }
      private plan(delay: number) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.view.requestMeasure({
            key: this,
            read: (view) => this.read(view),
            write: (list) => this.write(list),
          });
        }, delay);
      }
      private read(view: EditorView) {
        const { scrollHeight, clientHeight } = view.scrollDOM;
        const { length } = view.state.doc;
        if (clientHeight === 0) return [];
        return rulerMarks(view.state).map((mark) => {
          const top = view.lineBlockAt(Math.min(mark.from, length)).top;
          const { bottom } = view.lineBlockAt(Math.min(mark.to, length));
          return {
            color: mark.color,
            side: mark.side,
            top: Math.round((top / scrollHeight) * clientHeight),
            height: Math.max(3, Math.round(((bottom - top) / scrollHeight) * clientHeight)),
          };
        });
      }
      private write(list: Array<{ color: string; side: string; top: number; height: number }>) {
        const key = JSON.stringify(list);
        if (key === this.now) return;
        this.now = key;
        this.box.replaceChildren(
          ...list.map(({ color, side, top, height }) => {
            const mark = document.createElement('i');
            mark.dataset.side = side;
            mark.style.cssText = `top: ${top}px; height: ${height}px; background: ${color}`;
            return mark;
          }),
        );
      }
      destroy() {
        clearTimeout(this.timer);
        this.box.remove();
      }
    },
  ),
  EditorView.baseTheme({
    '.cm-ruler': {
      position: 'absolute',
      zIndex: '4',
      top: '0',
      right: '0',
      bottom: '0',
      width: '11px',
      pointerEvents: 'none',
    },
    '.cm-ruler i': { position: 'absolute', width: '4px', borderRadius: '1px' },
    '.cm-ruler i[data-side="left"]': { left: '1px' },
    '.cm-ruler i[data-side="right"]': { left: '6px' },
  }),
];
