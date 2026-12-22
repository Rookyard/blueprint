import { Note, NotePencil } from '@phosphor-icons/react';
import { registerCommands, registerView } from '../../workspace/registry';
import { openView, useWorkspace } from '../../workspace/store';
import { ABOUT_COMMAND, ABOUT_KEYS } from './hover/About';
import { canOpenByKeyboard, openByKeyboard } from './hover/controller';
import { type NotesParams, NotesView } from './view/NotesView';
import { writeNote } from './write/open';

registerView<NotesParams>({
  type: 'notes',
  icon: Note,
  title: () => 'Notes',
  key: () => 'notes',
  component: NotesView,
  tile: { order: 3, params: {}, label: 'Notes' },
});

/** The file in front, when there is one. */
function openPath(): string | null {
  const { panes, activePane, tabs } = useWorkspace.getState();
  const active = panes.find((p) => p.id === activePane)?.active;
  const tab = active ? tabs[active] : undefined;
  const path = tab?.type === 'editor' ? (tab.params as { path?: unknown }).path : null;
  return typeof path === 'string' ? path : null;
}

registerCommands(
  {
    id: 'notes.open',
    title: 'Show all notes',
    group: 'Notes',
    icon: Note,
    run: () => void openView('notes', {}),
  },
  {
    id: 'notes.write',
    title: 'Write a note',
    group: 'Notes',
    keys: 'Ctrl+Alt+N',
    icon: NotePencil,
    run: () => {
      const path = openPath();
      writeNote(path ? { path } : null);
    },
  },
  {
    id: ABOUT_COMMAND,
    title: 'Show what this connects to',
    group: 'Notes',
    keys: ABOUT_KEYS,
    when: canOpenByKeyboard,
    run: () => void openByKeyboard(),
  },
);
