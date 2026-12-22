/** The terminal at the bottom of the window. */
import { MagnifyingGlass, Plus, TerminalWindow } from '@phosphor-icons/react';
import { useProject } from '../../state/project';
import { registerCommands, registerPanel } from '../../workspace/registry';
import { togglePanel } from '../../workspace/store';
import { TerminalPanel } from './TerminalPanel';
import { activeScreen, newTerminal, panelOpen, setFinding, takeFocus, toggleTerminal } from './terminals';

registerPanel({
  id: 'terminal',
  side: 'bottom',
  title: 'Terminal',
  icon: TerminalWindow,
  order: 1,
  component: TerminalPanel,
});

const inProject = () => useProject.getState().current !== null;
const showing = () => inProject() && panelOpen() && activeScreen() !== undefined;
/** Taken before the editor or a terminal sees the keys. */
const everywhere = { anywhere: true };
registerCommands(
  {
    id: 'terminal.toggle',
    title: 'Show or hide the terminal',
    group: 'Terminal',
    keys: 'Ctrl+`',
    icon: TerminalWindow,
    when: inProject,
    run: toggleTerminal,
    ...everywhere,
  },
  {
    id: 'terminal.new',
    title: 'New terminal',
    group: 'Terminal',
    keys: 'Ctrl+Shift+`',
    icon: Plus,
    when: inProject,
    run: async () => {
      togglePanel('bottom', 'terminal', true);
      if (await newTerminal()) takeFocus();
    },
    ...everywhere,
  },
  {
    id: 'terminal.find',
    title: 'Find in the terminal',
    group: 'Terminal',
    icon: MagnifyingGlass,
    when: showing,
    run: () => setFinding(true),
  },
  {
    id: 'terminal.clear',
    title: 'Clear the terminal',
    group: 'Terminal',
    when: showing,
    run: () => activeScreen()?.term.clear(),
  },
);
