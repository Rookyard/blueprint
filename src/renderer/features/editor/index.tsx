import { FileCode } from '@phosphor-icons/react';
import { baseName } from '../../../shared';
import { commandById, registerCommands, registerView } from '../../workspace/registry';
import { watchForLeftovers } from './buffers/leftovers';
import { Editor, type EditorParams } from './Editor';
import { activeSession, editorCommands } from './view/commands';

registerView<EditorParams>({
  type: 'editor',
  icon: FileCode,
  title: (p) => baseName(p.path),
  key: (p) => p.path,
  component: Editor,
});

watchForLeftovers();
registerCommands(
  ...editorCommands.map((command) => ({
    id: command.id,
    title: command.title,
    group: command.group,
    keys: command.keys,
    when: () => {
      // The command box can go to a line by itself. One entry is enough.
      if (command.id === 'editor.goToLine' && commandById('go.line')) return false;
      return command.anywhere || Boolean(activeSession()?.view);
    },
    run: async () => {
      const session = activeSession();
      if (session?.view) await command.run(session.view, session);
      else if (command.anywhere) await command.run(undefined as never, undefined as never);
    },
  })),
);
