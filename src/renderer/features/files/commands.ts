import {
  ArrowsInLineVertical,
  Crosshair,
  Eye,
  FilePlus,
  FolderPlus,
  MagnifyingGlass,
  TreeStructure,
} from '@phosphor-icons/react';
import { useProject } from '../../state/project';
import { changeSettings, settingsNow } from '../../state/settings';
import { toastError } from '../../ui';
import { registerCommands } from '../../workspace/registry';
import { openView, useWorkspace } from '../../workspace/store';
import type { Arrange } from './rows';
import { step, useSearch } from './searchState';
import {
  arrangeBy,
  askForFocus,
  collapseAll,
  find,
  placeForNew,
  revealInTree,
  startNew,
  useTree,
} from './tree';

const group = 'Files';
const inProject = () => useProject.getState().current !== null;
const showSidebar = () => useWorkspace.setState((s) => ({ sidebar: { ...s.sidebar, open: true } }));
const fileInFront = (): string | null => {
  const { panes, activePane, tabs } = useWorkspace.getState();
  const active = panes.find((pane) => pane.id === activePane)?.active;
  const tab = active ? tabs[active] : undefined;
  return tab?.type === 'editor' ? (tab.params as { path: string }).path : null;
};
const arrange = (value: Arrange) => () => {
  showSidebar();
  arrangeBy(value);
};

/** Words that are marked anywhere are probably what someone wants to look for. */
const markedWords = (): string | undefined => {
  const field = document.activeElement;
  const marked =
    field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
      ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0)
      : (getSelection()?.toString() ?? '');
  return marked !== '' && marked.length <= 200 && !marked.includes('\n') ? marked : undefined;
};

registerCommands(
  {
    id: 'files.search',
    title: 'Search in files',
    group,
    keys: 'Ctrl+Shift+F',
    icon: MagnifyingGlass,
    when: inProject,
    run: () => {
      const text = markedWords();
      openView('search', text === undefined ? {} : { text });
      useSearch.setState((s) => ({ asked: s.asked + 1 }));
    },
  },
  {
    id: 'files.next-result',
    title: 'Next search result',
    group,
    keys: 'F4',
    when: () => useSearch.getState().hits.length > 0,
    run: () => step(1),
  },
  {
    id: 'files.previous-result',
    title: 'Previous search result',
    group,
    keys: 'Shift+F4',
    when: () => useSearch.getState().hits.length > 0,
    run: () => step(-1),
  },
  {
    id: 'files.new-file',
    title: 'New file',
    group,
    keys: 'Ctrl+N',
    icon: FilePlus,
    when: inProject,
    run: () => {
      showSidebar();
      return startNew('new-file', placeForNew());
    },
  },
  {
    id: 'files.new-folder',
    title: 'New folder',
    group,
    icon: FolderPlus,
    when: inProject,
    run: () => {
      showSidebar();
      return startNew('new-folder', placeForNew());
    },
  },
  {
    id: 'files.focus',
    title: 'Go to the file organizer',
    group,
    keys: 'Ctrl+Shift+E',
    icon: TreeStructure,
    when: inProject,
    run: () => {
      showSidebar();
      askForFocus();
    },
  },
  {
    id: 'files.find',
    title: 'Find a file in the organizer',
    group,
    icon: MagnifyingGlass,
    when: inProject,
    run: () => {
      showSidebar();
      find('');
    },
  },
  {
    id: 'files.show-current',
    title: 'Show the open file in the organizer',
    group,
    icon: Crosshair,
    when: () => fileInFront() !== null,
    run: async () => {
      const path = fileInFront();
      if (path) await revealInTree(path);
      askForFocus();
    },
  },
  {
    id: 'files.close-folders',
    title: 'Close all folders',
    group,
    icon: ArrowsInLineVertical,
    when: () => inProject() && useTree.getState().open.size > 0,
    run: () => {
      arrangeBy('folders');
      collapseAll([]);
    },
  },
  {
    id: 'files.show-ignored',
    title: 'Show or hide ignored files',
    group,
    icon: Eye,
    when: inProject,
    run: () => changeSettings({ files: { showIgnored: !settingsNow().files.showIgnored } }).catch(toastError),
  },
  {
    id: 'files.arrange-folders',
    title: 'Arrange files in folders',
    group,
    when: inProject,
    run: arrange('folders'),
  },
  {
    id: 'files.arrange-areas',
    title: 'Arrange files by what they are',
    group,
    when: inProject,
    run: arrange('areas'),
  },
  {
    id: 'files.arrange-recent',
    title: 'Arrange files by latest change',
    group,
    when: inProject,
    run: arrange('recent'),
  },
);
