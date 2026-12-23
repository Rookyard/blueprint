/** Pointing at a name while the program stands still shows what it is right now. */
import { syntaxTree } from '@codemirror/language';
import { Prec } from '@codemirror/state';
import { hoverTooltip, type Tooltip } from '@codemirror/view';
import type { ProjectPath } from '../../../../shared';
import { api } from '../../../api';
import { drawIn } from '../../editor/public';
import { frameNow, useLook } from '../look';
import { HoverValue } from '../Values';
import { expressionAt } from './expression';

export const valueCards = (path: ProjectPath) =>
  Prec.high(
    hoverTooltip(
      async (view, position): Promise<Tooltip | null> => {
        const { sessionId, frameId, turn } = useLook.getState();
        const frame = frameNow();
        if (!sessionId || !frameId || frame?.path !== path) return null;
        const { state } = view;
        const line = state.doc.lineAt(position);
        const found = expressionAt(line.text, position - line.from);
        if (!found) return null;
        const node = syntaxTree(state).resolveInner(line.from + found.from, 1);
        if (/String|Comment|JSXText|TypeName|TypeDefinition/.test(node.name)) return null;
        const value = await api.debug
          .evaluate(sessionId, found.text, { frameId, look: true })
          .catch(() => null);
        if (!value || useLook.getState().turn !== turn || view.state.doc !== state.doc) return null;
        // What a function is, the other card says better.
        if (/^(function|class|method|type)$/i.test(value.type ?? '')) return null;
        return {
          pos: line.from + found.from,
          end: line.from + found.to,
          above: true,
          create() {
            const dom = document.createElement('div');
            const destroy = drawIn(view, dom, <HoverValue text={found.text} value={value} />);
            return { dom, destroy };
          },
        };
      },
      { hoverTime: 260, hideOnChange: true },
    ),
  );
