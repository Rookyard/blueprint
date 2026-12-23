/**
 * Breakpoints in the margin. While a file is open, its text knows best where they are: they move along
 * with every key, and the project hears about it.
 */
import { type EditorState, Prec, StateEffect, StateField } from '@codemirror/state';
import { type EditorView, GutterMarker, gutter, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { Breakpoint, ProjectPath } from '../../../../shared';
import { api } from '../../../api';
import { useDebug } from '../../../state/debug';
import { toastError } from '../../../ui';
import { togglePoint } from '../actions';
import { sayBreakpoint } from '../words';
import { nowField } from './now';

export interface Held {
  point: Breakpoint;
  /** Where its line begins. */
  pos: number;
}
const setPoints = StateEffect.define<Breakpoint[]>();
const startOf = (state: EditorState, line: number) =>
  state.doc.line(Math.max(1, Math.min(state.doc.lines, line))).from;

export const pointsField = StateField.define<Held[]>({
  create: () => [],
  update(value, tr) {
    let held = value;
    if (tr.docChanged && held.length > 0) {
      held = held.flatMap((h) => {
        const pos = moved(h.pos, tr.startState, tr.changes);
        return pos === null ? [] : [{ ...h, pos: tr.newDoc.lineAt(pos).from }];
      });
    }
    for (const effect of tr.effects) {
      if (effect.is(setPoints)) {
        held = effect.value.map((point) => ({ point, pos: startOf(tr.state, point.line) }));
      }
    }
    return held;
  },
});
/** Null when the whole line was taken out and nothing came in its place. */
function moved(
  pos: number,
  before: EditorState,
  changes: { mapPos(pos: number, side?: number): number; iterChanges: ViewUpdate['changes']['iterChanges'] },
): number | null {
  const line = before.doc.lineAt(pos);
  let gone = false;
  changes.iterChanges((from, to, _a, _b, text) => {
    const all = from <= line.from && to >= Math.min(line.to + 1, before.doc.length);
    // The last line goes together with the line break before it.
    const last = line.number === before.doc.lines && from === line.from - 1 && to === line.to;
    if (line.length > 0 && text.length === 0 && (all || last)) gone = true;
  });
  if (gone) return null;
  // Text put in front of the first letter, such as a new line, moves it down. Indenting doesn't.
  const indent = line.text.length - line.text.trimStart().length;
  return changes.mapPos(line.from + indent, 1);
}

// Shapes, not only colors: a dot stops, a dot with two lines stops sometimes, a diamond only writes something down.
const DOT = '<circle cx="6" cy="6" r="4.6"/>';
const SHAPES = {
  dot: DOT,
  some: `${DOT}<path class="cut" d="M3.8 4.8h4.4M3.8 7.2h4.4"/>`,
  log: '<path d="M6 .7 11.3 6 6 11.3.7 6Z"/>',
  lost: '<circle cx="6" cy="6" r="4.2" class="open"/><path class="line" d="M3.1 8.9 8.9 3.1"/>',
};
export type PointShape = keyof typeof SHAPES;
export const shapeOf = (point: Breakpoint): PointShape =>
  point.on && point.state === 'never'
    ? 'lost'
    : point.log
      ? 'log'
      : point.when || (point.after ?? 0) > 1
        ? 'some'
        : 'dot';
export const drawShape = (shape: PointShape) =>
  `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">${SHAPES[shape]}</svg>`;
const ARROW =
  '<svg class="cm-hereArrow" width="16" height="12" viewBox="0 0 16 12" aria-hidden="true"><path d="M1 3h7V.8L14.6 6 8 11.2V9H1Z"/></svg>';

class Mark extends GutterMarker {
  constructor(
    readonly held: Breakpoint | null,
    readonly here: 'now' | 'caller' | 'error' | null,
  ) {
    super();
  }
  get label() {
    if (!this.held) return this.here === 'caller' ? 'It came from here' : 'It stands here';
    return ['Breakpoint', sayBreakpoint(this.held)].filter(Boolean).join(': ');
  }
  get key() {
    const p = this.held;
    return `${this.here} ${p?.id} ${p?.on} ${p && shapeOf(p)} ${this.label}`;
  }
  override eq(other: Mark) {
    return other.key === this.key;
  }
  override toDOM() {
    const mark = document.createElement('span');
    mark.className = 'cm-stop';
    mark.title = this.label;
    if (this.held) {
      mark.dataset.point = shapeOf(this.held);
      mark.dataset.on = String(this.held.on);
      mark.innerHTML = drawShape(shapeOf(this.held));
    }
    if (this.here) {
      mark.dataset.here = this.here;
      mark.insertAdjacentHTML('beforeend', ARROW);
    }
    return mark;
  }
}
const stopGutter = (path: ProjectPath) =>
  gutter({
    class: 'cm-stopGutter',
    renderEmptyElements: true,
    lineMarker(view, line) {
      const held = view.state.field(pointsField, false)?.find((h) => h.pos === line.from);
      const now = view.state.field(nowField, false);
      const here =
        now?.at === line.from ? (now.error ? 'error' : 'now') : now?.caller === line.from ? 'caller' : null;
      return held || here ? new Mark(held?.point ?? null, here) : null;
    },
    lineMarkerChange: (update) =>
      update.startState.field(pointsField, false) !== update.state.field(pointsField, false) ||
      update.startState.field(nowField, false) !== update.state.field(nowField, false),
    domEventHandlers: {
      mousedown(view, line, event) {
        if ((event as MouseEvent).button !== 0) return false;
        event.preventDefault();
        void togglePoint(path, view.state.doc.lineAt(line.from).number);
        return true;
      },
    },
  });

/** Moves on their way to the project. Until they've arrived, what comes back from there is old. */
const sending = new Map<ProjectPath, number>();
async function tell(path: ProjectPath, moves: Array<{ id: string; line: number }>, gone: string[]) {
  const lines = new Map(moves.map((m) => [m.id, m.line]));
  useDebug.setState((s) => ({
    breakpoints: s.breakpoints
      .filter((p) => !gone.includes(p.id))
      .map((p) => (lines.has(p.id) ? { ...p, line: lines.get(p.id) ?? p.line } : p)),
  }));
  sending.set(path, (sending.get(path) ?? 0) + 1);
  try {
    for (const id of gone) await api.debug.removeBreakpoint(id);
    if (moves.length > 0) await api.debug.moveBreakpoints(path, moves);
  } catch (error) {
    toastError(error);
  } finally {
    const left = (sending.get(path) ?? 1) - 1;
    if (left > 0) sending.set(path, left);
    else sending.delete(path);
    // Those who waited look again.
    useDebug.setState((s) => ({ breakpoints: [...s.breakpoints] }));
  }
}

const follower = (path: ProjectPath) =>
  ViewPlugin.fromClass(
    class {
      private readonly stop: () => void;
      private over = false;
      constructor(private view: EditorView) {
        this.stop = useDebug.subscribe((s, before) => {
          if (s.breakpoints !== before.breakpoints) this.take();
        });
        queueMicrotask(() => this.take());
      }
      private take() {
        if (this.over) return;
        const held = this.view.state.field(pointsField, false) ?? [];
        const { doc } = this.view.state;
        const busy = sending.has(path);
        const next = useDebug
          .getState()
          .breakpoints.filter((p) => p.path === path)
          .map((p) => {
            const mine = busy ? held.find((h) => h.point.id === p.id) : undefined;
            return mine ? { ...p, line: doc.lineAt(mine.pos).number } : p;
          });
        const same =
          next.length === held.length &&
          next.every((p, i) => p === held[i]?.point && startOf(this.view.state, p.line) === held[i]?.pos);
        if (!same) this.view.dispatch({ effects: setPoints.of(next) });
      }
      update(update: ViewUpdate) {
        if (!update.docChanged) return;
        const was = update.startState.field(pointsField, false) ?? [];
        if (was.length === 0) return;
        const now = update.state.field(pointsField, false) ?? [];
        const known = new Map(useDebug.getState().breakpoints.map((p) => [p.id, p.line]));
        const moves = now
          .map((h) => ({ id: h.point.id, line: update.state.doc.lineAt(h.pos).number }))
          .filter((m) => known.has(m.id) && known.get(m.id) !== m.line);
        const gone = was
          .map((h) => h.point.id)
          .filter((id) => known.has(id) && !now.some((h) => h.point.id === id));
        if (moves.length + gone.length > 0) queueMicrotask(() => void tell(path, moves, gone));
      }
      destroy() {
        this.over = true;
        this.stop();
      }
    },
  );

export const points = (path: ProjectPath) => [pointsField, follower(path), Prec.high(stopGutter(path))];
