/** Quiet marks on lines somebody else just changed: a tint that fades, then a thin bar that stays a while. */
import {
  type EditorState,
  RangeSet,
  StateEffect,
  StateField,
  type Text,
  type Transaction,
} from '@codemirror/state';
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
import { api } from '../../../api';
import { agentColor, useAgents } from '../../../state/agents';
import { lastChangeTo, useHistory } from '../../../state/history';
import { changedByOther } from '../buffers';
import { editsBetween } from '../buffers/merge';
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
/** Changes from before the file was opened. */
const seed = StateEffect.define<ChangeMark[]>();

export function colorOf(actor: Actor): string {
  return actor.kind === 'agent' ? agentColor(useAgents.getState().connected, actor.agentId) : 'var(--ink-3)';
}

function markFor(doc: Text, from: number, insert: string, actor: Actor, at: number): ChangeMark {
  let to = from + insert.length;
  const removed = insert.trim() === '';
  let start = doc.lineAt(from);
  // Text added after a line break belongs to the lines it made, not the one it was added behind.
  if (insert.startsWith('\n') && from === start.to && start.number < doc.lines && !removed) {
    start = doc.line(start.number + 1);
  }
  if (insert.endsWith('\n') && !removed) to--;
  return { from: start.from, to: Math.max(start.from, to), at, actor, removed };
}
function marksFrom(tr: Transaction): ChangeMark[] {
  const found: ChangeMark[] = [];
  for (const effect of tr.effects) {
    if (!effect.is(changedByOther)) continue;
    const { actor, at, edits } = effect.value;
    for (const edit of edits) {
      found.push(markFor(tr.newDoc, tr.changes.mapPos(edit.from, -1), edit.insert, actor, at));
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
      if (effect.is(seed)) {
        marks = [...effect.value, ...marks];
        now = Date.now();
      }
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
    private onScroll = () => this.seen();
    constructor(private view: EditorView) {
      view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true });
    }
    /** The first and last position that are really on screen. */
    private sight() {
      const { scrollTop, clientHeight } = this.view.scrollDOM;
      return {
        from: this.view.lineBlockAtHeight(scrollTop).from,
        to: this.view.lineBlockAtHeight(scrollTop + clientHeight).to,
      };
    }
    /** Once the person has scrolled to the change, there's nothing left to point at. */
    private seen() {
      const session = sessionOf(this.view.state);
      const elsewhere = session?.ui.getState().elsewhere;
      if (!session || !elsewhere || elsewhere.line > this.view.state.doc.lines) return;
      const at = this.view.state.doc.line(elsewhere.line).from;
      const { from, to } = this.sight();
      if (from <= at && at <= to) session.set({ elsewhere: null });
    }

    update(update: ViewUpdate) {
      const before = update.startState.field(changesField).marks;
      const { marks } = update.state.field(changesField);
      if (marks === before) return;
      this.plan();
      const added = update.transactions.flatMap(marksFrom);
      // What's on screen can only be read once the update is over.
      if (added.length > 0) queueMicrotask(() => this.tell(added));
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
      if (view.scrollDOM.clientHeight === 0) return;
      const { from, to } = this.sight();
      const hidden = added.filter((m) => m.to < from || m.from > to);
      const first = hidden[0];
      const session = sessionOf(view.state);
      if (!first || !session || first.actor.kind !== 'agent') return;
      const { agentId, name } = first.actor;
      const known = useAgents.getState().connected.find((a) => a.id === agentId);
      const line = view.state.doc.lineAt(Math.min(first.from, view.state.doc.length)).number;
      clearTimeout(this.notice);
      this.notice = setTimeout(() => session.set({ elsewhere: null }), 12_000);
      session.set({
        elsewhere: { line, places: hidden.length, color: colorOf(first.actor), name: known?.name ?? name },
      });
    }
    destroy() {
      clearTimeout(this.timer);
      clearTimeout(this.notice);
      this.view.scrollDOM.removeEventListener('scroll', this.onScroll);
    }
  },
);

/** Needs `changesField` too, which the marks beside functions also read. */
export const changeMarks = [bars, clock];

/**
 * Someone often opens a file because an agent just changed it. Then the bars are there from the start, as
 * long as that was the last change to the file: later edits by the person would be marked as the agent's.
 */
export async function showEarlierChanges(view: EditorView): Promise<void> {
  const session = sessionOf(view.state);
  if (!session) return;
  const moment = lastChangeTo(useHistory.getState().moments, session.path);
  if (moment?.actor.kind !== 'agent') return;
  // Someone else wrote in the same file in the middle, so not every line would be the agent's.
  if (moment.files.some((file) => file.path === session.path && file.runs)) return;
  const at = Date.parse(moment.at);
  if (Date.now() - at > BAR) return;
  const { doc } = view.state;
  const { actor } = moment;
  const before = await api.history.fileAt(moment.id, session.path, 'before').catch(() => null);
  if (before?.text == null || view.state.doc !== doc || view.state.field(changesField).marks.length > 0)
    return;
  let shift = 0;
  // The timeline gives the file as it was on disk, with the line endings Windows uses.
  const marks = editsBetween(before.text.replace(/\r\n?/g, '\n'), doc.toString()).map(
    ({ from, to, insert }): ChangeMark => {
      const start = from + shift;
      shift += insert.length - (to - from);
      return markFor(doc, start, insert, actor, at);
    },
  );
  if (marks.length > 0) view.dispatch({ effects: seed.of(marks) });
}
