/** The menu under the right mouse button. It's about the place that was clicked. */

import type { EditorView } from '@codemirror/view';
import {
  ArrowSquareOut,
  ArrowsOutLineVertical,
  ChatText,
  ClipboardText,
  ClockCounterClockwise,
  Copy,
  Graph,
  ListMagnifyingGlass,
  NotePencil,
  Scissors,
} from '@phosphor-icons/react';
import { lastChangeTo, useHistory } from '../../../state/history';
import { keysInWords, type MenuItem, toast } from '../../../ui';
import { keysNow } from '../../../workspace/keys';
import { goTo } from '../../../workspace/store';
import { askAgent } from '../../chat/public';
import { writeNote } from '../../notes/public';
import { takeApart, worthTakingApart } from '../../parts/public';
import { showChangesTo } from '../../timeline/public';
import { functionAt } from '../view/commands';
import { goToDefinition, showUsesAt } from '../view/jump';
import { positionOf } from '../view/position';
import type { Session } from '../view/session';

/** A click outside the selection moves the cursor there first, as everywhere else on Windows. */
export function placeCursorForMenu(view: EditorView, event: { clientX: number; clientY: number }) {
  const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (position === null) return;
  const inside = view.state.selection.ranges.some((r) => !r.empty && r.from <= position && position <= r.to);
  if (!inside) view.dispatch({ selection: { anchor: position } });
  view.focus();
}

function clipboard(view: EditorView, act: 'cut' | 'copy') {
  view.focus();
  document.execCommand(act);
}
async function paste(view: EditorView) {
  view.focus();
  try {
    const text = await navigator.clipboard.readText();
    view.dispatch(view.state.replaceSelection(text.replace(/\r\n?/g, '\n')), {
      scrollIntoView: true,
      userEvent: 'input.paste',
    });
  } catch {
    toast("The clipboard can't be read from this menu.", { hint: `${keysInWords('Ctrl+V')} pastes.` });
  }
}

export function menuFor(session: Session): MenuItem[] {
  const { view, path } = session;
  if (!view) return [];
  const { state } = view;
  const { main } = state.selection;
  const word = state.wordAt(main.head);
  const here = functionAt(view);
  const name = here?.node.name;
  const selected = !main.empty;
  // Without a selection, "this" is the function the cursor is in.
  const from = selected ? main.from : (here?.from ?? state.doc.lineAt(main.head).from);
  const to = selected ? main.to : (here?.to ?? state.doc.lineAt(main.head).to);
  return [
    ...(word
      ? [
          {
            label: 'Go to where this is made',
            icon: ArrowSquareOut,
            keys: keysNow('editor.definition'),
            run: () => void goToDefinition(view),
          },
          {
            label: 'Show what uses this',
            icon: ListMagnifyingGlass,
            keys: keysNow('editor.uses'),
            run: () => void showUsesAt(view),
          },
          'divider' as const,
        ]
      : []),
    {
      label: name ? `Show ${name} in the blueprint` : 'Show this file in the blueprint',
      icon: Graph,
      keys: keysNow('editor.inBlueprint'),
      run: () => goTo({ blueprint: here?.node.id ?? path }),
    },
    ...(here && worthTakingApart(here.node)
      ? [
          {
            label: `Take ${name} apart`,
            icon: ArrowsOutLineVertical,
            keys: keysNow('editor.apart'),
            run: () => takeApart(here.node.id),
          },
        ]
      : []),
    ...(lastChangeTo(
      useHistory.getState().moments.filter((m) => m.kind !== 'start'),
      path,
      here?.node.id,
    )
      ? [
          {
            label: `See what changed in ${name ?? 'this file'}`,
            icon: ClockCounterClockwise,
            run: () => showChangesTo(here ? { symbolId: here.node.id } : { path }),
          },
        ]
      : []),
    {
      label: name ? `Write a note about ${name}` : 'Write a note about this file',
      icon: NotePencil,
      run: () => writeNote(here ? { symbolId: here.node.id } : { path }),
    },
    {
      label: selected ? 'Ask an agent about the selection' : `Ask an agent about ${name ?? 'this line'}`,
      icon: ChatText,
      run: () =>
        askAgent({
          attach: [
            {
              kind: 'selection',
              path,
              range: { start: positionOf(state.doc, from), end: positionOf(state.doc, to) },
              text: state.sliceDoc(from, to),
            },
          ],
        }),
    },
    'divider',
    ...(state.readOnly
      ? []
      : [
          {
            label: 'Cut',
            icon: Scissors,
            keys: 'Ctrl+X',
            disabled: !selected,
            run: () => clipboard(view, 'cut'),
          },
        ]),
    { label: 'Copy', icon: Copy, keys: 'Ctrl+C', disabled: !selected, run: () => clipboard(view, 'copy') },
    ...(state.readOnly
      ? []
      : [{ label: 'Paste', icon: ClipboardText, keys: 'Ctrl+V', run: () => void paste(view) }]),
  ];
}
