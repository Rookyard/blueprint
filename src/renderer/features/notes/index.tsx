import { Note, NotePencil } from '@phosphor-icons/react';
import { registerCommands, registerPanel, registerView } from '../../workspace/registry';
import { openView } from '../../workspace/store';
import { ABOUT_COMMAND, ABOUT_KEYS } from './hover/About';
import { canOpenByKeyboard, openByKeyboard } from './hover/controller';
import { frontPath } from './view/front';
import { NotesPanel, useNotesOnFront } from './view/NotesPanel';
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

registerPanel({
  id: 'notes',
  side: 'right',
  title: 'Notes on this file',
  icon: Note,
  order: 3,
  component: NotesPanel,
  useBadge: useNotesOnFront,
});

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
    keys: 'Alt+N',
    icon: NotePencil,
    run: () => {
      const path = frontPath();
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
