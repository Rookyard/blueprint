/** Where every function sits in the text right now, also while it's being typed in. */
import { type EditorState, StateEffect, StateField, type Text } from '@codemirror/state';
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { SymbolId, SymbolNode } from '../../../../shared';
import { api } from '../../../api';
import { useGraph } from '../../../state/graph';
import { offsetOf } from './position';
import { sessionOf } from './session';

export interface Placed {
  node: SymbolNode;
  from: number;
  to: number;
  nameFrom: number;
  nameTo: number;
}
export const setSymbols = StateEffect.define<SymbolNode[]>();

export function place(doc: Text, nodes: SymbolNode[]): Placed[] {
  return nodes
    .filter((node) => node.kind !== 'file')
    .map((node) => ({
      node,
      from: offsetOf(doc, node.range.start),
      to: offsetOf(doc, node.range.end),
      nameFrom: offsetOf(doc, node.nameRange.start),
      nameTo: offsetOf(doc, node.nameRange.end),
    }))
    .sort((a, b) => a.from - b.from || b.to - a.to);
}
export const symbolsField = StateField.define<Placed[]>({
  create: () => [],
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setSymbols)) return place(tr.newDoc, effect.value);
    if (!tr.docChanged || value.length === 0) return value;
    return value
      .map((p) => ({
        node: p.node,
        from: tr.changes.mapPos(p.from, 1),
        to: tr.changes.mapPos(p.to, -1),
        nameFrom: tr.changes.mapPos(p.nameFrom, 1),
        nameTo: tr.changes.mapPos(p.nameTo, -1),
      }))
      .filter((p) => p.to > p.from);
  },
});
export const symbolsIn = (state: EditorState): Placed[] => state.field(symbolsField, false) ?? [];

/** Kinds that count as "a function" for marks and the line above them. */
const SHOWN = new Set(['function', 'component', 'hook', 'method', 'class', 'style']);
export const isShown = (p: Placed) => SHOWN.has(p.node.kind);

/** The boxes around a position, from the outside in. */
export function around(state: EditorState, position: number): Placed[] {
  return symbolsIn(state).filter((p) => p.from <= position && position <= p.to);
}
/** The function whose own name is at a position. */
export const namedAt = (state: EditorState, position: number): Placed | undefined =>
  symbolsIn(state).find((p) => p.nameFrom <= position && position <= p.nameTo);

/** The box that the word at a position leads to, from the wires of the saved project. */
export function wiredAt(state: EditorState, position: number): SymbolId | null {
  const { out, graph } = useGraph.getState();
  const inside = around(state, position);
  const word = state.wordAt(position);
  if (!word) return null;
  const text = state.sliceDoc(word.from, word.to);
  for (const id of [...inside.map((p) => p.node.id).reverse(), sessionOf(state)?.path ?? '']) {
    for (const wire of out.get(id) ?? []) {
      const target = graph.symbols[wire.to];
      if (target && target.name.split('.').pop() === text) return target.id;
    }
  }
  return null;
}

/** Do these places still match the text? A saved graph can be a moment behind. */
function fits(doc: Text, nodes: SymbolNode[]): boolean {
  return nodes.every((n) => {
    if (n.kind === 'file') return true;
    if (n.range.end.line > doc.lines) return false;
    const from = offsetOf(doc, n.nameRange.start);
    const text = doc.sliceString(from, offsetOf(doc, n.nameRange.end));
    return text === '' || n.name === text || n.name.endsWith(text) || n.name === 'default';
  });
}

export const symbolReader = ViewPlugin.fromClass(
  class {
    private timer: ReturnType<typeof setTimeout> | undefined;
    private asked = 0;
    private stop: () => void;

    constructor(private view: EditorView) {
      this.plan(0);
      this.stop = useGraph.subscribe((now, before) => {
        const path = sessionOf(view.state)?.path;
        if (path && now.graph.files[path] !== before.graph.files[path]) this.plan(0);
      });
    }
    update(update: ViewUpdate) {
      // Longer files wait for a longer pause, so reading them never gets in the way of typing.
      if (update.docChanged) this.plan(220 + Math.min(900, update.state.doc.length / 1200));
    }
    private plan(delay: number) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.read(), delay);
    }
    private async read() {
      const { view } = this;
      const session = sessionOf(view.state);
      if (!session) return;
      const turn = ++this.asked;
      const { doc } = view.state;
      const { graph } = useGraph.getState();
      const file = graph.files[session.path];
      const saved = file?.symbols.map((id) => graph.symbols[id]).filter((s) => s !== undefined) ?? [];
      let nodes: SymbolNode[] = saved;
      if (session.buffer.dirty || !fits(doc, saved)) {
        const read = await api.graph.parseText(session.path, doc.toString()).catch(() => null);
        if (read === null || turn !== this.asked || view.state.doc !== doc) return;
        nodes = read;
      }
      if (nodes.length === 0 && symbolsIn(view.state).length === 0) return;
      view.dispatch({ effects: setSymbols.of(nodes) });
    }
    destroy() {
      clearTimeout(this.timer);
      this.asked++;
      this.stop();
    }
  },
);
