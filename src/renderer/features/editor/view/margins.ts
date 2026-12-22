/** What the app knows about each function, shown right beside it: notes, recent changes, connections. */
import { type EditorState, RangeSet, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  GutterMarker,
  gutter,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import type { Actor, Note, SymbolId } from '../../../../shared';
import { useAgents } from '../../../state/agents';
import { useGraph } from '../../../state/graph';
import { useHistory } from '../../../state/history';
import { useNotes } from '../../../state/notes';
import { sayWhen } from '../../../ui';
import { goTo } from '../../../workspace/store';
import { takeApart, worthTakingApart } from '../../parts/public';
import { changesField, colorOf } from './changes';
import { showUses } from './jump';
import { sessionOf } from './session';
import { around, isShown, type Placed, symbolsField, symbolsIn } from './symbols';

/** How long ago still counts as "lately". */
const LATELY = 2 * 60 * 60_000;

export interface Facts {
  notes: Note[];
  changed: { actor: Actor; at: string } | null;
  usedBy: number;
  uses: number;
}
export function factsAbout(id: SymbolId, path: string, now = Date.now()): Facts {
  const { out, into } = useGraph.getState();
  const notes = Object.values(useNotes.getState().notes)
    .filter((n) => n.symbolId === id && !n.done)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  let changed: Facts['changed'] = null;
  for (const moment of useHistory.getState().moments) {
    if (now - Date.parse(moment.at) > LATELY) break;
    if (moment.actor.kind !== 'agent') continue;
    if (moment.files.some((f) => f.path === path && f.symbols.some((s) => s.id === id))) {
      changed = { actor: moment.actor, at: moment.at };
      break;
    }
  }
  return {
    notes,
    changed,
    usedBy: new Set((into.get(id) ?? []).map((w) => w.from)).size,
    uses: new Set((out.get(id) ?? []).map((w) => w.to)).size,
  };
}

/** Something the marks depend on changed outside the text. */
const factsChanged = StateEffect.define<null>();

// The mark beside a function

const NOTE =
  '<svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M2.1 1.6h8.8v6.3l-3.5 3.5H2.1z"/><path d="M10.9 7.9H7.4v3.5"/><path d="M4.3 4.2h4.4M4.3 6.4h2"/></svg>';
const CHANGED =
  '<svg width="13" height="13" viewBox="0 0 13 13" fill="currentColor" aria-hidden="true"><rect x="3.5" y="3.5" width="6" height="6" rx="1.5"/></svg>';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

class AboutMark extends GutterMarker {
  constructor(
    readonly name: string,
    readonly color: string | null,
    readonly notes: string[],
    readonly careful: boolean,
    readonly label: string,
  ) {
    super();
  }
  override eq(other: AboutMark) {
    return (
      other.color === this.color &&
      other.label === this.label &&
      other.careful === this.careful &&
      other.notes.join() === this.notes.join()
    );
  }
  override toDOM() {
    const hasNotes = this.notes.length > 0;
    const mark = document.createElement(hasNotes ? 'button' : 'span');
    mark.className = 'cm-aboutMark';
    mark.innerHTML = hasNotes ? NOTE : CHANGED;
    const color = this.color ?? (this.careful ? 'var(--changed)' : null);
    if (color) mark.style.setProperty('--who', color);
    mark.title = this.label;
    mark.setAttribute('aria-label', this.label);
    if (hasNotes) {
      mark.dataset.note = 'true';
      (mark as HTMLButtonElement).type = 'button';
      // The line above the function says the same and is in reach of the keyboard.
      mark.tabIndex = -1;
      mark.addEventListener('mousedown', (e) => e.preventDefault());
      mark.addEventListener('click', () => {
        const [first] = this.notes;
        if (first) goTo({ noteId: first });
      });
    } else mark.setAttribute('role', 'img');
    return mark;
  }
}
function aboutMarks(state: EditorState): RangeSet<GutterMarker> {
  const path = sessionOf(state)?.path;
  if (!path) return RangeSet.empty;
  const live = state.field(changesField, false)?.marks ?? [];
  const list = [];
  const taken = new Set<number>();
  for (const placed of symbolsIn(state)) {
    if (!isShown(placed)) continue;
    const { notes, changed } = factsAbout(placed.node.id, path);
    const mark = live.findLast((m) => m.actor.kind === 'agent' && m.from <= placed.to && m.to >= placed.from);
    const by = changed?.actor ?? mark?.actor;
    if (notes.length === 0 && !by) continue;
    const line = state.doc.lineAt(placed.nameFrom).from;
    if (taken.has(line)) continue;
    taken.add(line);
    const when = changed?.at ?? (mark ? new Date(mark.at).toISOString() : '');
    const label = [
      by && by.kind === 'agent' ? `${nameOf(by)} changed ${placed.node.name} ${lower(sayWhen(when))}` : '',
      notes.length > 0 ? `${plural(notes.length, 'note')} about ${placed.node.name}` : '',
    ]
      .filter(Boolean)
      .join('. ');
    list.push(
      new AboutMark(
        placed.node.name,
        by ? colorOf(by) : null,
        notes.map((n) => n.id),
        notes.some((n) => n.kind === 'careful'),
        label,
      ).range(line),
    );
  }
  return RangeSet.of(list, true);
}
const nameOf = (actor: Extract<Actor, { kind: 'agent' }>) =>
  useAgents.getState().connected.find((a) => a.id === actor.agentId)?.name ?? actor.name;
const lower = (when: string) => (/^\d/.test(when) && !when.endsWith('ago') ? `at ${when}` : when);

const marksField = StateField.define<RangeSet<GutterMarker>>({
  create: aboutMarks,
  update(value, tr) {
    const again =
      tr.effects.some((e) => e.is(factsChanged)) ||
      tr.startState.field(symbolsField, false) !== tr.state.field(symbolsField, false) ||
      tr.startState.field(changesField, false) !== tr.state.field(changesField, false);
    if (!again) return value;
    // Between readings of the file the marks only have to move along with the text.
    return tr.docChanged && !tr.effects.length ? value.map(tr.changes) : aboutMarks(tr.state);
  },
});
const aboutGutter = gutter({
  class: 'cm-aboutGutter',
  renderEmptyElements: false,
  markers: (view) => view.state.field(marksField),
  initialSpacer: () => new (class extends GutterMarker {})(),
});

// The quiet line above a function

export const setHovered = StateEffect.define<SymbolId | null>();
const hoveredField = StateField.define<SymbolId | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setHovered)) return effect.value;
    return value;
  },
});

class Lens extends WidgetType {
  constructor(
    readonly id: SymbolId,
    readonly name: string,
    readonly facts: Facts,
    readonly beside: boolean,
    readonly indent: string,
    readonly long: boolean,
  ) {
    super();
  }
  override eq(other: Lens) {
    return (
      other.id === this.id &&
      other.beside === this.beside &&
      other.indent === this.indent &&
      other.long === this.long &&
      other.facts.usedBy === this.facts.usedBy &&
      other.facts.uses === this.facts.uses &&
      other.facts.notes.length === this.facts.notes.length
    );
  }
  override toDOM(view: EditorView) {
    const row = document.createElement('span');
    row.className = 'cm-lens';
    row.dataset.beside = String(this.beside);
    if (this.indent) row.append(this.indent);
    const { usedBy, uses, notes } = this.facts;
    const add = (label: string, about: string, act: () => void) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-label', `${label}. ${about}`);
      button.tabIndex = -1;
      button.addEventListener('mousedown', (e) => e.preventDefault());
      button.addEventListener('click', act);
      row.append(button);
    };
    if (usedBy > 0) add(`used by ${usedBy}`, `See what uses ${this.name}`, () => showUses(view, this.id));
    if (uses > 0) {
      add(`uses ${uses}`, `See ${this.name} in the blueprint`, () => goTo({ blueprint: this.id }));
    }
    const [note] = notes;
    if (note) add(plural(notes.length, 'note'), `Read about ${this.name}`, () => goTo({ noteId: note.id }));
    if (this.long) add('take apart', `See ${this.name} in named pieces`, () => takeApart(this.id));
    return row;
  }
  override ignoreEvent() {
    return true;
  }
}
/** The blank line above a function and its comment, if there is one: a place that moves nothing. */
export function lensSpot(state: EditorState, placed: Placed): { at: number; beside: boolean } {
  const { doc } = state;
  const first = doc.lineAt(placed.from);
  let number = first.number - 1;
  while (number >= 1) {
    const text = doc.line(number).text.trim();
    if (text === '') return { at: doc.line(number).to, beside: false };
    if (!/^(\/\/|\/\*|\*|#|@|"""|''')/.test(text)) break;
    number--;
  }
  return { at: doc.lineAt(placed.nameFrom).to, beside: true };
}
const lens = EditorView.decorations.compute(
  [hoveredField, symbolsField, 'selection', marksField],
  (state) => {
    const session = sessionOf(state);
    if (!session) return Decoration.none;
    const wanted = new Map<SymbolId, { placed: Placed; facts: Facts; long: boolean }>();
    /** The innermost function that has something to say. */
    const add = (list: Placed[]) => {
      for (const placed of list.filter(isShown).reverse()) {
        const facts = factsAbout(placed.node.id, session.path);
        const long = worthTakingApart(placed.node);
        if (facts.usedBy + facts.uses + facts.notes.length === 0 && !long) continue;
        wanted.set(placed.node.id, { placed, facts, long });
        return;
      }
    };
    add(around(state, state.selection.main.head));
    const hovered = state.field(hoveredField);
    const over = hovered && symbolsIn(state).find((p) => p.node.id === hovered);
    if (over) add(around(state, over.nameFrom));
    const list = [];
    for (const { placed, facts, long } of wanted.values()) {
      const { at, beside } = lensSpot(state, placed);
      const blank = state.doc.lineAt(at);
      const wide = state.doc.lineAt(placed.from).text;
      const indent = beside ? '' : wide.slice(0, wide.length - wide.trimStart().length).slice(blank.length);
      list.push(
        Decoration.widget({
          widget: new Lens(placed.node.id, placed.node.name, facts, beside, indent, long),
          side: 2,
        }).range(at),
      );
    }
    return Decoration.set(list, true);
  },
);

const watcher = ViewPlugin.fromClass(
  class {
    private stops: Array<() => void>;
    private waiting = false;
    constructor(private view: EditorView) {
      const again = () => {
        if (this.waiting) return;
        this.waiting = true;
        queueMicrotask(() => {
          this.waiting = false;
          if (this.stops.length > 0) view.dispatch({ effects: factsChanged.of(null) });
        });
      };
      this.stops = [
        useNotes.subscribe(again),
        useHistory.subscribe(again),
        useGraph.subscribe(again),
        useAgents.subscribe((now, before) => now.connected !== before.connected && again()),
      ];
    }
    update(update: ViewUpdate) {
      if (!update.selectionSet && !update.docChanged && !update.transactions.length) return;
      const session = sessionOf(update.state);
      if (!session) return;
      const inside = around(update.state, update.state.selection.main.head).map((p) => p.node.id);
      if (inside.join('\n') !== session.ui.getState().inside.join('\n')) {
        queueMicrotask(() => session.set({ inside }));
      }
    }
    destroy() {
      for (const stop of this.stops) stop();
      this.stops = [];
    }
  },
  {
    eventHandlers: {
      mousemove(event, view) {
        const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
        const over = position === null ? undefined : around(view.state, position).filter(isShown).at(-1);
        const id = over?.node.id ?? null;
        if (id !== view.state.field(hoveredField)) view.dispatch({ effects: setHovered.of(id) });
      },
      mouseleave(_event, view) {
        if (view.state.field(hoveredField)) view.dispatch({ effects: setHovered.of(null) });
      },
    },
  },
);

/** The parts that always run, whatever the settings say. */
export const functionFacts = [hoveredField, marksField, watcher];
/** The marks and the line above functions, for `settings.editor.margins`. */
export const margins = [aboutGutter, lens];

/** Where functions with notes begin. */
export function notedPlaces(state: EditorState): number[] {
  const noted = new Set(
    Object.values(useNotes.getState().notes).flatMap((n) => (n.symbolId && !n.done ? [n.symbolId] : [])),
  );
  if (noted.size === 0) return [];
  return symbolsIn(state)
    .filter((p) => noted.has(p.node.id))
    .map((p) => p.nameFrom);
}
