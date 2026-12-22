/** Underlines what the language helpers complain about, and keeps the list in the header current. */
import { type EditorState, RangeSet, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { Diagnostic } from '../../../../shared';
import { api } from '../../../api';
import { useGraph } from '../../../state/graph';
import { positionOf, spanOf } from './position';
import { sessionOf } from './session';

export interface PlacedProblem {
  problem: Diagnostic;
  from: number;
  to: number;
}
export const setProblems = StateEffect.define<Diagnostic[]>();
export const problemsField = StateField.define<PlacedProblem[]>({
  create: () => [],
  update(value, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setProblems)) continue;
      return effect.value
        .map((problem) => ({ problem, ...spanOf(tr.newDoc, problem.range) }))
        .sort((a, b) => a.from - b.from);
    }
    if (!tr.docChanged) return value;
    return value
      .map((p) => ({
        problem: p.problem,
        from: tr.changes.mapPos(p.from, 1),
        to: tr.changes.mapPos(p.to, -1),
      }))
      .filter((p) => p.to >= p.from);
  },
  provide: (field) => EditorView.decorations.compute([field], (state) => underlines(state)),
});
function underlines(state: EditorState): DecorationSet {
  const list = state.field(problemsField).map(({ problem, from, to }) => {
    if (to > from)
      return Decoration.mark({ class: `cm-problem cm-problem-${problem.severity}` }).range(from, to);
    // Nothing to underline, for example a missing bracket at the end: take the letter before it.
    const line = state.doc.lineAt(from);
    return from > line.from
      ? Decoration.mark({ class: `cm-problem cm-problem-${problem.severity}` }).range(from - 1, from)
      : Decoration.line({ class: 'cm-problem-point' }).range(line.from);
  });
  return list.length > 0 ? RangeSet.of(list, true) : Decoration.none;
}
export const problemsAt = (state: EditorState, position: number): Diagnostic[] =>
  (state.field(problemsField, false) ?? [])
    .filter((p) => p.from - (p.from === p.to ? 1 : 0) <= position && position <= p.to)
    .map((p) => p.problem);

const reader = ViewPlugin.fromClass(
  class {
    private timer: ReturnType<typeof setTimeout> | undefined;
    private asked = 0;
    private stop: () => void;
    constructor(private view: EditorView) {
      this.plan(300);
      // A change in another file can fix or cause a problem here.
      this.stop = useGraph.subscribe((now, before) => {
        if (now.graph.version !== before.graph.version) this.plan(500);
      });
    }
    update(update: ViewUpdate) {
      if (update.docChanged) this.plan(500);
      const now = update.state.field(problemsField);
      if (now === update.startState.field(problemsField)) return;
      const session = sessionOf(update.state);
      const { doc } = update.state;
      queueMicrotask(() =>
        session?.set({
          problems: now.map((p) => ({
            ...p.problem,
            range: { start: positionOf(doc, p.from), end: positionOf(doc, p.to) },
          })),
        }),
      );
    }
    private plan(delay: number) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.read(), delay);
    }
    private async read() {
      const session = sessionOf(this.view.state);
      if (!session) return;
      const turn = ++this.asked;
      const { doc } = this.view.state;
      await session.buffer.tellHelpers();
      const found = await api.graph.diagnostics(session.path).catch(() => []);
      if (turn !== this.asked || this.view.state.doc !== doc) return;
      if (found.length === 0 && this.view.state.field(problemsField).length === 0) return;
      this.view.dispatch({ effects: setProblems.of(found) });
    }
    destroy() {
      clearTimeout(this.timer);
      this.asked++;
      this.stop();
    }
  },
);
export const problems = [problemsField, reader];

/** F8 and Shift+F8. */
export function nextProblem(view: EditorView, direction: 1 | -1 = 1): boolean {
  const list = view.state.field(problemsField, false) ?? [];
  if (list.length === 0) return false;
  const { head } = view.state.selection.main;
  const found =
    direction === 1
      ? (list.find((p) => p.from > head) ?? list[0])
      : (list.findLast((p) => p.from < head) ?? list.at(-1));
  if (!found) return false;
  view.dispatch({
    selection: { anchor: found.from },
    effects: EditorView.scrollIntoView(found.from, { y: 'center' }),
  });
  view.focus();
  return true;
}
