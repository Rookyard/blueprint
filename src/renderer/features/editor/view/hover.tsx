/** The card under the pointer: what's wrong, what it is, what it connects to and who wrote about it. */
import { type EditorView, hoverTooltip, type Tooltip } from '@codemirror/view';
import type { Diagnostic, HoverInfo, SymbolId } from '../../../../shared';
import { api } from '../../../api';
import { useGraph } from '../../../state/graph';
import { HoverCard } from '../parts/HoverCard';
import { positionOf, spanOf } from './position';
import { problemsAt } from './problems';
import { sessionOf } from './session';
import { isShown, namedAt, wiredAt } from './symbols';

/** Boxes that have something to say about themselves. */
const hasCard = (id: SymbolId | null | undefined): SymbolId | null => {
  const symbol = id ? useGraph.getState().graph.symbols[id] : undefined;
  return symbol && symbol.kind !== 'file' ? symbol.id : null;
};

export async function whatIsAt(
  view: EditorView,
  offset: number,
): Promise<{
  from: number;
  to: number;
  info: HoverInfo | null;
  symbolId: SymbolId | null;
  problems: Diagnostic[];
} | null> {
  const session = sessionOf(view.state);
  if (!session) return null;
  const { doc } = view.state;
  const { line, column } = positionOf(doc, offset);
  const word = view.state.wordAt(offset);
  const named = namedAt(view.state, offset);
  const known =
    (named && isShown(named) ? named.node.id : null) ?? (word ? wiredAt(view.state, offset) : null);
  const problems = problemsAt(view.state, offset);
  let info: HoverInfo | null = null;
  if (word || problems.length > 0) {
    await session.buffer.tellHelpers();
    info = await api.graph.hover(session.path, line, column).catch(() => null);
  }
  if (view.state.doc !== doc) return null;
  const symbolId = hasCard(info?.symbolId) ?? hasCard(known);
  if (!info?.code && !info?.doc && !symbolId && problems.length === 0) return null;
  const span = info ? spanOf(doc, info.range) : (word ?? { from: offset, to: offset });
  return { from: span.from, to: Math.max(span.to, span.from), info, symbolId, problems };
}

export const hoverCards = hoverTooltip(
  async (view, offset): Promise<Tooltip | null> => {
    const found = await whatIsAt(view, offset);
    const session = sessionOf(view.state);
    if (!found || !session) return null;
    return {
      pos: found.from,
      end: found.to,
      above: true,
      create() {
        const dom = document.createElement('div');
        const away = session.mount(
          dom,
          <HoverCard
            path={session.path}
            info={found.info}
            symbolId={found.symbolId}
            problems={found.problems}
          />,
        );
        return { dom, destroy: away };
      },
    };
  },
  { hoverTime: 380, hideOnChange: true },
);
