/** Quiet marks on lines somebody else just changed: a tint that fades, then a thin bar that stays a while. */
import { type EditorState, RangeSet, StateEffect, StateField, type Transaction } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  gutter,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import type { Actor } from '../../../../shared';
import { agentColor, useAgents } from '../../../state/agents';
import { changedByOther } from '../buffers';
import { sessionOf } from './session';

/** The tint starts to fade after this. */
export const TINT = 5000;
/** The bar goes away after this. */
export const BAR = 10 * 60_000;

export interface ChangeMark {
  /** Start of the first line, and somewhere in the last one. */
  from: number;
  to: number;
  at: number;
  actor: Actor;
  removed: boolean;
}
const tick = StateEffect.define<number>();

export function colorOf(actor: Actor): string {
  return actor.kind === 'agent' ? agentColor(useAgents.getState().connected, actor.agentId) : 'var(--ink-3)';
}

function marksFrom(tr: Transaction): ChangeMark[] {
  const found: ChangeMark[] = [];
  for (const effect of tr.effects) {
    if (!effect.is(changedByOther)) continue;
    const { actor, at, edits } = effect.value;
    for (const edit of edits) {
      const from = tr.changes.mapPos(edit.from, -1);
      let to = from + edit.insert.length;
      const removed = edit.insert.trim() === '';
      let start = tr.newDoc.lineAt(from);
      // Text added after a line break belongs to the lines it made, not the one it was added behind.
      if (edit.insert.startsWith('\n') && from === start.to && start.number < tr.newDoc.lines && !removed) {
        start = tr.newDoc.line(start.number + 1);
      }
      if (edit.insert.endsWith('\n') && !removed) to--;
      found.push({ from: start.from, to: Math.max(start.from, to), at, actor, removed });
    }
  }
  return found;
}

export const changesField = StateField.define<{ marks: ChangeMark[]; now: number }>({
  create: () => ({ marks: [], now: 0 }),
  update(value, tr) {
    let { marks, now } = value;
    if (tr.docChanged && marks.length > 0) {
      marks = marks.map((m) => ({
        ...m,
        from: tr.changes.mapPos(m.from, -1),
        to: tr.changes.mapPos(m.to, 1),
      }));
    }
    const added = marksFrom(tr);
    if (added.length > 0) {
      marks = [...marks, ...added].slice(-400);
      now = added[0]?.at ?? now;
    }
    for (const effect of tr.effects) {
      if (!effect.is(tick)) continue;
      now = effect.value;
      marks = marks.filter((m) => now - m.at < BAR);
    }
    return marks === value.marks && now === value.now ? value : { marks, now };
  },
  provide: (field) => EditorView.decorations.compute([field], (state) => tints(state)),
});

/** Every marked line once, the newest change winning. */
export function markedLines(state: EditorState): Map<number, ChangeMark> {
  const lines = new Map<number, ChangeMark>();
  for (const mark of state.field(changesField, false)?.marks ?? []) {
    const first = state.doc.lineAt(Math.min(mark.from, state.doc.length)).number;
    const last = state.doc.lineAt(Math.min(mark.to, state.doc.length)).number;
    for (let n = first; n <= last; n++) lines.set(n, mark);
  }
  return lines;
}
function tints(state: EditorState): DecorationSet {
  const { now, marks } = state.field(changesField);
  if (marks.length === 0) return Decoration.none;
  const list = [];
  for (const [number, mark] of markedLines(state)) {
    // The tint stays in place a little longer than it shows, so it can fade.
    if (mark.removed || now - mark.at > TINT + 4000) continue;
    list.push(
      Decoration.line({
        class: 'cm-theirs',
        attributes: {
          style: `--who: ${colorOf(mark.actor)}`,
          'data-age': now - mark.at >= TINT ? 'old' : 'new',
        },
      }).range(state.doc.line(number).from),
    );
  }
  return Decoration.set(list, true);
}

class Bar extends GutterMarker {
  constructor(
    readonly color: string,
    readonly removed: boolean,
  ) {
    super();
  }
  override eq(other: Bar) {
    return other.color === this.color && other.removed === this.removed;
  }
  override toDOM() {
    const bar = document.createElement('div');
    bar.className = 'cm-changeBar';
    bar.style.setProperty('--who', this.color);
    if (this.removed) bar.dataset.removed = 'true';
    return bar;
  }
}
const bars = gutter({
  class: 'cm-changeGutter',
  markers: (view) => {
    const list = [...markedLines(view.state)].map(([number, mark]) =>
      new Bar(colorOf(mark.actor), mark.removed).range(view.state.doc.line(number).from),
    );
    return RangeSet.of(list, true);
  },
  lineMarkerChange: (update) => update.startState.field(changesField) !== update.state.field(changesField),
});

/** Ages the marks, and says so when a change happened out of sight. */
const clock = ViewPlugin.fromClass(
  class {
    private timer: ReturnType<typeof setTimeout> | undefined;
    private notice: ReturnType<typeof setTimeout> | undefined;
    constructor(private view: EditorView) {}

    update(update: ViewUpdate) {
      const before = update.startState.field(changesField).marks;
      const { marks } = update.state.field(changesField);
      if (marks === before) return;
      this.plan();
      const added = update.transactions.flatMap(marksFrom);
      if (added.length > 0) this.tell(added);
    }
    private plan() {
      clearTimeout(this.timer);
      const { marks } = this.view.state.field(changesField);
      if (marks.length === 0) return;
      const now = Date.now();
      const next = Math.min(
        ...marks.flatMap((m) => [TINT, TINT + 4001, BAR].map((age) => m.at + age - now).filter((t) => t > 0)),
      );
      if (!Number.isFinite(next)) return;
      this.timer = setTimeout(() => {
        this.view.dispatch({ effects: tick.of(Date.now()) });
        this.plan();
      }, next + 20);
    }
    private tell(added: ChangeMark[]) {
      const { view } = this;
      const { from, to } = view.viewport;
      const hidden = added.filter((m) => m.to < from || m.from > to);
      const first = hidden[0];
      const session = sessionOf(view.state);
      if (!first || !session || first.actor.kind !== 'agent') return;
      const { agentId, name } = first.actor;
      const known = useAgents.getState().connected.find((a) => a.id === agentId);
      const line = view.state.doc.lineAt(Math.min(first.from, view.state.doc.length)).number;
      clearTimeout(this.notice);
      this.notice = setTimeout(() => session.set({ elsewhere: null }), 12_000);
      queueMicrotask(() =>
        session.set({
          elsewhere: { line, places: hidden.length, color: colorOf(first.actor), name: known?.name ?? name },
        }),
      );
    }
    destroy() {
      clearTimeout(this.timer);
      clearTimeout(this.notice);
    }
  },
);

/** Needs `changesField` too, which the marks beside functions also read. */
export const changeMarks = [bars, clock];
