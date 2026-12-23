/** Everything the editor can do by name: for the command box, the keyboard and the menus. */
import {
  addCursorAbove,
  addCursorBelow,
  copyLineDown,
  copyLineUp,
  deleteLine,
  indentLess,
  indentMore,
  insertBlankLine,
  moveLineDown,
  moveLineUp,
  toggleBlockComment,
  toggleComment,
} from '@codemirror/commands';
import { foldAll, foldCode, unfoldAll, unfoldCode } from '@codemirror/language';
import { selectNextOccurrence } from '@codemirror/search';
import type { EditorView, KeyBinding } from '@codemirror/view';
import type { Settings } from '../../../../shared';
import { changeSettings, settingsNow } from '../../../state/settings';
import { toast } from '../../../ui';
import { keysOf } from '../../../workspace/keys';
import { goTo, useWorkspace } from '../../../workspace/store';
import { takeApart } from '../../parts/public';
import { saveAll, saveFile } from '../buffers';
import { findNext, findPrevious, hasFind, selectAllLike } from './find';
import { showCard } from './hover';
import { goToDefinition, showUsesAt } from './jump';
import { factsAbout } from './margins';
import { nextProblem } from './problems';
import type { Session } from './session';
import { around, isShown } from './symbols';
import { lineAbove, selectLines } from './typing';

export interface EditorCommand {
  id: string;
  title: string;
  group: string;
  keys?: string;
  /** Works without an open editor. */
  anywhere?: boolean;
  run: (view: EditorView, session: Session) => unknown;
}

/** The next match of what was looked for. Before anything was, the bar asks. */
const again = (find: (view: EditorView) => boolean, view: EditorView, session: Session) =>
  hasFind(view.state) ? find(view) : session.openBar('find');

export const editorCommands: EditorCommand[] = [
  {
    id: 'editor.save',
    title: 'Save',
    group: 'File',
    keys: 'Ctrl+S',
    // While two versions wait for a choice, saving means choosing.
    run: (_v, s) => (s.buffer.info.clash ? s.set({ comparing: true }) : saveFile(s.path)),
  },
  {
    id: 'editor.saveAll',
    title: 'Save all files',
    group: 'File',
    keys: 'Ctrl+Shift+S',
    anywhere: true,
    run: () => saveAll(),
  },
  {
    id: 'editor.find',
    title: 'Find in this file',
    group: 'Edit',
    keys: 'Ctrl+F',
    run: (_v, s) => s.openBar('find'),
  },
  {
    id: 'editor.replace',
    title: 'Replace in this file',
    group: 'Edit',
    keys: 'Ctrl+H',
    run: (_v, s) => s.openBar('replace'),
  },
  {
    id: 'editor.findNext',
    title: 'Next match',
    group: 'Edit',
    keys: 'F3',
    run: (view, s) => again(findNext, view, s),
  },
  {
    id: 'editor.findPrevious',
    title: 'Match before this one',
    group: 'Edit',
    keys: 'Shift+F3',
    run: (view, s) => again(findPrevious, view, s),
  },
  {
    id: 'editor.goToLine',
    title: 'Go to a line',
    group: 'Go',
    keys: 'Ctrl+G',
    run: (_v, s) => s.openBar('line'),
  },
  {
    id: 'editor.definition',
    title: 'Go to where this is made',
    group: 'Go',
    keys: 'F12',
    run: (view) => goToDefinition(view),
  },
  {
    id: 'editor.uses',
    title: 'Show what uses this',
    group: 'Go',
    keys: 'Shift+F12',
    run: (view) => showUsesAt(view),
  },
  {
    id: 'editor.about',
    title: 'Show what this is',
    group: 'Go',
    keys: 'Alt+Enter',
    run: (view) => showCard(view),
  },
  {
    id: 'editor.notes',
    title: 'Read the notes about this function',
    group: 'Go',
    run: (view, s) => {
      const here = functionAt(view);
      const [note] = here ? factsAbout(here.node.id, s.path).notes : [];
      if (note) goTo({ noteId: note.id });
      else
        toast(here ? `Nobody wrote a note about ${here.node.name} yet.` : "The cursor isn't in a function.");
    },
  },
  {
    id: 'editor.inBlueprint',
    title: 'Show this in the blueprint',
    group: 'Go',
    keys: 'Alt+B',
    run: (view, s) => goTo({ blueprint: functionAt(view)?.node.id ?? s.path }),
  },
  {
    id: 'editor.apart',
    title: 'Take this function apart',
    group: 'Code',
    keys: 'Alt+A',
    // Outside any function, the whole file is what there is to take apart.
    run: (view, s) => takeApart(functionAt(view)?.node.id ?? s.path),
  },
  {
    id: 'editor.nextProblem',
    title: 'Next problem',
    group: 'Go',
    keys: 'F8',
    run: (view) => nextProblem(view),
  },
  {
    id: 'editor.previousProblem',
    title: 'Problem before this one',
    group: 'Go',
    keys: 'Shift+F8',
    run: (view) => nextProblem(view, -1),
  },
  {
    id: 'editor.comment',
    title: 'Turn lines into a comment or back',
    group: 'Edit',
    keys: 'Ctrl+/',
    run: toggleComment,
  },
  {
    id: 'editor.blockComment',
    title: 'Wrap in a comment',
    group: 'Edit',
    keys: 'Shift+Alt+A',
    run: toggleBlockComment,
  },
  { id: 'editor.lineUp', title: 'Move lines up', group: 'Edit', keys: 'Alt+Up', run: moveLineUp },
  { id: 'editor.lineDown', title: 'Move lines down', group: 'Edit', keys: 'Alt+Down', run: moveLineDown },
  { id: 'editor.copyUp', title: 'Copy lines up', group: 'Edit', keys: 'Shift+Alt+Up', run: copyLineUp },
  {
    id: 'editor.copyDown',
    title: 'Copy lines down',
    group: 'Edit',
    keys: 'Shift+Alt+Down',
    run: copyLineDown,
  },
  { id: 'editor.deleteLine', title: 'Delete lines', group: 'Edit', keys: 'Ctrl+Shift+K', run: deleteLine },
  {
    id: 'editor.lineBelow',
    title: 'New line below',
    group: 'Edit',
    keys: 'Ctrl+Enter',
    run: insertBlankLine,
  },
  {
    id: 'editor.lineAbove',
    title: 'New line above',
    group: 'Edit',
    keys: 'Ctrl+Shift+Enter',
    run: lineAbove,
  },
  { id: 'editor.selectLine', title: 'Select the line', group: 'Selection', keys: 'Ctrl+L', run: selectLines },
  {
    id: 'editor.selectNext',
    title: 'Also select the next one like this',
    group: 'Selection',
    keys: 'Ctrl+D',
    run: selectNextOccurrence,
  },
  {
    id: 'editor.selectAllLike',
    title: 'Select every one like this',
    group: 'Selection',
    keys: 'Ctrl+Shift+L',
    run: (view) => {
      if (selectAllLike(view)) toast('The first 5,000 are selected. Replace all reaches the rest.');
    },
  },
  {
    id: 'editor.cursorAbove',
    title: 'Another cursor above',
    group: 'Selection',
    keys: 'Ctrl+Alt+Up',
    run: addCursorAbove,
  },
  {
    id: 'editor.cursorBelow',
    title: 'Another cursor below',
    group: 'Selection',
    keys: 'Ctrl+Alt+Down',
    run: addCursorBelow,
  },
  { id: 'editor.indent', title: 'Move lines in', group: 'Edit', keys: 'Ctrl+]', run: indentMore },
  { id: 'editor.outdent', title: 'Move lines out', group: 'Edit', keys: 'Ctrl+[', run: indentLess },
  { id: 'editor.fold', title: 'Fold this part', group: 'View', keys: 'Ctrl+Shift+[', run: foldCode },
  { id: 'editor.unfold', title: 'Unfold this part', group: 'View', keys: 'Ctrl+Shift+]', run: unfoldCode },
  { id: 'editor.foldAll', title: 'Fold everything', group: 'View', run: foldAll },
  { id: 'editor.unfoldAll', title: 'Unfold everything', group: 'View', run: unfoldAll },
  {
    id: 'editor.wrap',
    title: 'Wrap long lines, or stop wrapping',
    group: 'View',
    keys: 'Alt+Z',
    anywhere: true,
    run: () => changeSettings({ editor: { wrap: !settingsNow().editor.wrap } }),
  },
];

/** The function the cursor is in. */
export const functionAt = (view: EditorView) =>
  around(view.state, view.state.selection.main.head).filter(isShown).at(-1);

/** `Ctrl+Shift+K` the way the editor writes it. */
export function toEditorKey(keys: string): string {
  return keys
    .split('+')
    .map((part) => {
      if (part === 'Ctrl') return 'Mod';
      if (part === 'Control') return 'Ctrl';
      if (/^(Up|Down|Left|Right)$/.test(part)) return `Arrow${part}`;
      return part.length === 1 ? part.toLowerCase() : part;
    })
    .join('-');
}
/**
 * The person's own shortcuts, or ours. They're handled here while the editor has the keyboard and go no
 * further, so the rest of the window doesn't run the same command a second time.
 */
export function keysFor(session: Session, own: Settings['keys']): KeyBinding[] {
  return editorCommands.flatMap((command) => {
    const keys = keysOf(command, own);
    if (!keys) return [];
    return {
      key: toEditorKey(keys),
      preventDefault: true,
      stopPropagation: true,
      run: (view) => {
        command.run(view, session);
        return true;
      },
    };
  });
}

const sessions = new Map<string, Session>();
export function keepSession(tabId: string, session: Session): () => void {
  sessions.set(tabId, session);
  return () => {
    if (sessions.get(tabId) === session) sessions.delete(tabId);
  };
}
/** The editor the person is in, when the tab in front is one. */
export function activeSession(): Session | null {
  const { panes, activePane } = useWorkspace.getState();
  const tab = panes.find((p) => p.id === activePane)?.active;
  return (tab && sessions.get(tab)) || null;
}
