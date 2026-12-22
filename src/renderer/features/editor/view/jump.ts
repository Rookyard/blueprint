/** Going places: to where a thing is made, to where it's used, to a line. */
import { ChangeSet, StateEffect, StateField, Text } from '@codemirror/state';
import { closeHoverTooltips, Decoration, EditorView, ViewPlugin } from '@codemirror/view';
import type { Location, Range, SymbolId } from '../../../../shared';
import { nameOfSymbol } from '../../../../shared';
import { api } from '../../../api';
import { useGraph } from '../../../state/graph';
import { toast } from '../../../ui';
import { goTo } from '../../../workspace/store';
import type { Buffer } from '../buffers';
import { editsBetween } from '../buffers/merge';
import { positionOf, spanOf } from './position';
import { sessionOf } from './session';
import { namedAt, symbolsIn, wiredAt } from './symbols';

const same = (a: Location, b: Location) =>
  a.path === b.path &&
  a.range.start.line === b.range.start.line &&
  a.range.start.column === b.range.start.column;
const unique = (list: Location[]) => list.filter((l, i) => list.findIndex((o) => same(l, o)) === i);
const placeOf = (id: SymbolId): Location | null => {
  const symbol = useGraph.getState().graph.symbols[id];
  return symbol ? { path: symbol.path, range: symbol.nameRange } : null;
};

/** The same, moved along with unsaved text when it's in this file. */
const placeNow = (view: EditorView, id: SymbolId): Location | null => {
  const here = symbolsIn(view.state).find((p) => p.node.id === id);
  const { doc } = view.state;
  return here
    ? {
        path: here.node.path,
        range: { start: positionOf(doc, here.nameFrom), end: positionOf(doc, here.nameTo) },
      }
    : placeOf(id);
};

/** Where the thing at a position is made. Falls back to the project's wires when the helpers don't know. */
export async function definitionsAt(view: EditorView, offset: number): Promise<Location[]> {
  const session = sessionOf(view.state);
  if (!session) return [];
  const wired = wiredAt(view.state, offset);
  const { line, column } = positionOf(view.state.doc, offset);
  await session.buffer.tellHelpers();
  const found = await api.graph.definition(session.path, line, column).catch(() => []);
  if (found.length > 0) return unique(found);
  const place = wired && placeOf(wired);
  return place ? [place] : [];
}

/** F12 and Ctrl+click. On the definition itself, shows what uses it. */
export async function goToDefinition(view: EditorView, offset = view.state.selection.main.head) {
  const session = sessionOf(view.state);
  if (!session) return;
  const word = view.state.wordAt(offset);
  const places = await definitionsAt(view, offset);
  const { doc } = view.state;
  const elsewhere = places.filter((p) => {
    if (p.path !== session.path) return true;
    const span = spanOf(doc, p.range);
    return offset < span.from || offset > span.to;
  });
  const [only] = elsewhere;
  if (elsewhere.length === 1 && only) goTo(only);
  else if (elsewhere.length > 1) {
    const name = word ? view.state.sliceDoc(word.from, word.to) : 'this';
    session.set({ peek: { title: `Places that make ${name}`, places: elsewhere, at: offset } });
  } else if (places.length > 0 || namedAt(view.state, offset)) await showUsesAt(view, offset);
  else if (word) toast(`Nothing in this project makes ${view.state.sliceDoc(word.from, word.to)}.`);
}

/** Every place the thing at a position is used. */
export async function showUsesAt(view: EditorView, offset = view.state.selection.main.head) {
  const session = sessionOf(view.state);
  const word = view.state.wordAt(offset);
  if (!session || !word) return;
  const name = view.state.sliceDoc(word.from, word.to);
  const { line, column } = positionOf(view.state.doc, offset);
  const known = namedAt(view.state, offset)?.node.id ?? wiredAt(view.state, offset);
  await session.buffer.tellHelpers();
  const found = await api.graph.references(session.path, line, column).catch(() => []);
  // The helpers count the place where a thing is made as a use. The person is asking about the others.
  const made = known ? placeNow(view, known) : null;
  const uses = unique(found).filter((place) => !made || !same(place, made));
  if (found.length > 0) open(view, name, uses, word.from);
  else open(view, name, known ? usesOf(known) : [], word.from, true);
}
/** The same for a function the app knows, from its wires. */
export function showUses(view: EditorView, id: SymbolId) {
  const at = view.state.selection.main.head;
  const place = placeOf(id);
  const here =
    sessionOf(view.state)?.path === place?.path && place ? spanOf(view.state.doc, place.range).from : at;
  open(view, nameOfSymbol(id), usesOf(id), here, true);
}
const usesOf = (id: SymbolId): Location[] => {
  const { into, graph } = useGraph.getState();
  return unique(
    (into.get(id) ?? []).flatMap((wire) => {
      const path = graph.symbols[wire.from]?.path ?? graph.files[wire.from]?.path;
      return path ? wire.sites.map((range) => ({ path, range })) : [];
    }),
  );
};
function open(view: EditorView, name: string, places: Location[], at: number, saved = false) {
  view.dispatch({ effects: closeHoverTooltips });
  if (places.length === 0) {
    toast(`Nothing uses ${name} yet.`);
    return;
  }
  sessionOf(view.state)?.set({ peek: { title: `Uses of ${name}`, places, at, saved } });
}

// Holding Ctrl over a word that leads somewhere

const setLink = StateEffect.define<{ from: number; to: number } | null>();
const linkField = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setLink)) return effect.value;
    return tr.docChanged ? null : value;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (link) =>
      link
        ? Decoration.set(Decoration.mark({ class: 'cm-goes' }).range(link.from, link.to))
        : Decoration.none,
    ),
});
const mac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac OS');
const goes = (event: MouseEvent | KeyboardEvent) => (mac ? event.metaKey : event.ctrlKey) && !event.altKey;

export const ctrlClick = [
  linkField,
  ViewPlugin.fromClass(
    class {
      private at: { x: number; y: number } | null = null;
      private asked = 0;
      constructor(readonly view: EditorView) {}

      point(event: MouseEvent) {
        this.at = { x: event.clientX, y: event.clientY };
        if (goes(event)) void this.look();
        else this.clear();
      }
      async look() {
        const { view, at } = this;
        const offset = at && view.posAtCoords(at);
        const word = offset === null ? null : view.state.wordAt(offset);
        const link = view.state.field(linkField);
        if (!word || offset === null) return this.clear();
        if (link && link.from === word.from) return;
        const turn = ++this.asked;
        const places = await definitionsAt(view, offset);
        if (turn !== this.asked) return;
        const useful = places.length > 0 || namedAt(view.state, offset);
        view.dispatch({ effects: setLink.of(useful ? { from: word.from, to: word.to } : null) });
      }
      clear() {
        this.asked++;
        if (this.view.state.field(linkField)) this.view.dispatch({ effects: setLink.of(null) });
      }
      leave() {
        this.at = null;
        this.clear();
      }
      destroy() {
        this.asked++;
      }
    },
    {
      eventHandlers: {
        mousemove(event) {
          this.point(event);
        },
        mouseleave() {
          this.leave();
        },
        keydown(event) {
          // Only Ctrl by itself: with another key it's a shortcut.
          if ((event.key === 'Control' || event.key === 'Meta') && goes(event)) void this.look();
          else this.clear();
        },
        blur() {
          this.clear();
        },
        keyup(event) {
          if (!goes(event)) this.clear();
        },
        mousedown(event, view) {
          if (event.button !== 0 || !goes(event) || event.shiftKey) return false;
          const offset = view.posAtCoords({ x: event.clientX, y: event.clientY });
          if (offset === null || !view.state.wordAt(offset)) return false;
          event.preventDefault();
          this.clear();
          view.dispatch({ selection: { anchor: offset } });
          void goToDefinition(view, offset);
          return true;
        },
      },
    },
  ),
];

// Showing a place that something else asked for

const setRevealed = StateEffect.define<{ from: number; to: number } | null>();
export const revealField = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setRevealed)) return effect.value;
    return value && tr.docChanged
      ? { from: tr.changes.mapPos(value.from), to: tr.changes.mapPos(value.to) }
      : value;
  },
  provide: (field) =>
    EditorView.decorations.compute([field], (state) => {
      const place = state.field(field);
      if (!place) return Decoration.none;
      const first = state.doc.lineAt(place.from).number;
      const last = Math.min(state.doc.lineAt(place.to).number, first + 200);
      const list = [];
      for (let n = first; n <= last; n++) {
        list.push(Decoration.line({ class: 'cm-revealed' }).range(state.doc.line(n).from));
      }
      return Decoration.set(list);
    }),
});
/** Where a place in the saved file is now, with changes that aren't saved yet. */
export function sinceSaved(buffer: Buffer, range: Range): Range {
  if (!buffer.dirty) return range;
  const saved = Text.of(buffer.savedText.split('\n'));
  const { from, to } = spanOf(saved, range);
  const edits = ChangeSet.of(editsBetween(buffer.savedText, buffer.text), saved.length);
  const start = edits.mapPos(from, 1);
  return {
    start: positionOf(buffer.doc, start),
    end: positionOf(buffer.doc, Math.max(start, edits.mapPos(to, -1))),
  };
}

const pending = new WeakMap<EditorView, ReturnType<typeof setTimeout>>();

/** Brings a place into view and marks its lines for a moment. Doesn't scroll when it's already in sight. */
export function reveal(view: EditorView, range: Range, select: boolean) {
  const { from, to } = spanOf(view.state.doc, range);
  const block = view.lineBlockAt(from);
  const { scrollTop, clientHeight } = view.scrollDOM;
  // The first lines can be under the function names that stay on top.
  const above = view.defaultLineHeight * 2;
  const inSight =
    clientHeight > 0 && block.top > scrollTop + above && block.bottom < scrollTop + clientHeight - 40;
  view.dispatch({
    selection: select ? { anchor: from } : undefined,
    effects: [
      setRevealed.of({ from, to }),
      ...(inSight ? [] : [EditorView.scrollIntoView(from, { y: 'start', yMargin: clientHeight * 0.28 })]),
    ],
  });
  if (select) view.focus();
  clearTimeout(pending.get(view));
  pending.set(
    view,
    setTimeout(() => view.dispatch({ effects: setRevealed.of(null) }), 1600),
  );
}
export const forgetReveal = (view: EditorView) => clearTimeout(pending.get(view));
