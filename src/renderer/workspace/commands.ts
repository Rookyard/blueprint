/** The frame's own commands: tabs, sides, panels, zoom and getting around. */
import {
  ArrowDown,
  ArrowLeft,
  ArrowLineDown,
  ArrowLineLeft,
  ArrowLineRight,
  ArrowLineUp,
  ArrowRight,
  ArrowsLeftRight,
  ArrowUDownLeft,
  ArrowUp,
  At,
  ClockClockwise,
  ClockCounterClockwise,
  Columns,
  CornersOut,
  FolderOpen,
  FrameCorners,
  Hash,
  House,
  MagnifyingGlass,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  PushPin,
  Rows,
  SidebarSimple,
  TreeView,
  X,
} from '@phosphor-icons/react';
import { api } from '../api';
import { closeTabsSafely, goHome } from '../app/closing';
import { usePhase } from '../app/phase';
import { showInFiles } from '../features/files/public';
import { openFolder } from '../features/home/public';
import { zoomInterface } from '../features/settings/public';
import { toast } from '../ui';
import { useCommandBox } from './box-state';
import { focusFront, focusNextPart, focusPanel, focusSide } from './focus';
import { normalKeys, ownCommandFor, STAND_IN } from './keys';
import { allCommands, allPanels, allTiles, type Command, registerCommands, viewType } from './registry';
import { switchTab } from './Switcher';
import {
  activeTab,
  canGoBack,
  canGoForward,
  moveTab,
  nudgeTab,
  openView,
  patchTab,
  pathOfTab,
  reopenTab,
  retrace,
  stepTab,
  toggleFocusMode,
  togglePanel,
  toggleSidebar,
  useWorkspace,
} from './store';

const state = useWorkspace.getState;
const inProject = () => usePhase.getState().phase === 'workspace';
const withTab = () => inProject() && activeTab() !== undefined;
const withTwoSides = () => inProject() && state().panes.length > 1;

export const openAnotherFolder = () => openFolder();
const zoom = async (direction: 'in' | 'out' | 'reset') => {
  toast(`Zoom ${Math.round((await zoomInterface(direction)) * 100)}%`);
};

export const frameCommands: Command[] = [
  {
    id: 'go.anywhere',
    title: 'Go to a file or function',
    group: 'Go',
    keys: 'Ctrl+P',
    icon: MagnifyingGlass,
    anywhere: true,
    when: inProject,
    run: () => useCommandBox.getState().show(''),
  },
  {
    id: 'go.command',
    title: 'Run a command',
    group: 'Go',
    keys: 'Ctrl+Shift+P',
    anywhere: true,
    home: true,
    run: () => useCommandBox.getState().show('>'),
  },
  {
    id: `${STAND_IN}inFile`,
    title: 'Go to a function in this file',
    group: 'Go',
    icon: At,
    keys: 'Ctrl+Shift+O',
    when: () => inProject() && pathOfTab(activeTab()) !== null,
    run: () => useCommandBox.getState().show('@'),
  },
  {
    id: `${STAND_IN}line`,
    title: 'Go to a line',
    group: 'Go',
    icon: Hash,
    keys: 'Ctrl+G',
    when: () => inProject() && pathOfTab(activeTab()) !== null,
    run: () => useCommandBox.getState().show(':'),
  },
  {
    id: 'go.back',
    title: 'Back to where you were',
    group: 'Go',
    keys: 'Alt+Left',
    icon: ArrowLeft,
    anywhere: true,
    when: () => inProject() && canGoBack(),
    run: () => retrace(-1),
  },
  {
    id: 'go.forward',
    title: 'Forward again',
    group: 'Go',
    keys: 'Alt+Right',
    icon: ArrowRight,
    anywhere: true,
    when: () => inProject() && canGoForward(),
    run: () => retrace(1),
  },

  {
    id: 'tab.close',
    title: 'Close tab',
    group: 'Tabs',
    keys: 'Ctrl+W',
    icon: X,
    when: withTab,
    run: async () => {
      const tab = activeTab();
      if (tab) await closeTabsSafely([tab.id]);
    },
  },
  {
    id: 'tab.closeOthers',
    title: 'Close the other tabs',
    group: 'Tabs',
    icon: X,
    when: () => withTab() && Object.keys(state().tabs).length > 1,
    run: async () => {
      const tab = activeTab();
      if (tab) await closeTabsSafely(Object.keys(state().tabs).filter((id) => id !== tab.id));
    },
  },
  {
    id: 'tab.closeAll',
    title: 'Close all tabs',
    group: 'Tabs',
    icon: X,
    when: withTab,
    run: async () => void (await closeTabsSafely(Object.keys(state().tabs))),
  },
  {
    id: 'tab.reopen',
    title: 'Open the last closed tab again',
    group: 'Tabs',
    keys: 'Ctrl+Shift+T',
    icon: ArrowUDownLeft,
    anywhere: true,
    when: () => inProject() && state().closed.length > 0,
    run: () => void reopenTab(),
  },
  {
    id: 'tab.keep',
    title: 'Keep this tab open',
    group: 'Tabs',
    icon: PushPin,
    when: () => inProject() && activeTab()?.preview === true,
    run: () => {
      const tab = activeTab();
      if (tab) patchTab(tab.id, { preview: false });
    },
  },
  {
    id: 'tab.recent',
    title: 'Switch to the last used tab',
    group: 'Tabs',
    icon: ClockCounterClockwise,
    keys: 'Ctrl+Tab',
    anywhere: true,
    repeats: true,
    when: inProject,
    run: () => switchTab(1),
  },
  {
    id: 'tab.recentBack',
    title: 'Switch tabs the other way',
    group: 'Tabs',
    icon: ClockClockwise,
    keys: 'Ctrl+Shift+Tab',
    anywhere: true,
    repeats: true,
    when: inProject,
    run: () => switchTab(-1),
  },
  {
    id: 'tab.next',
    title: 'Next tab',
    group: 'Tabs',
    icon: ArrowDown,
    keys: 'Ctrl+PageDown',
    anywhere: true,
    repeats: true,
    when: withTab,
    run: () => stepTab(1),
  },
  {
    id: 'tab.previous',
    title: 'Previous tab',
    group: 'Tabs',
    icon: ArrowUp,
    keys: 'Ctrl+PageUp',
    anywhere: true,
    repeats: true,
    when: withTab,
    run: () => stepTab(-1),
  },
  {
    id: 'tab.down',
    title: 'Move tab down',
    group: 'Tabs',
    icon: ArrowLineDown,
    keys: 'Ctrl+Shift+PageDown',
    repeats: true,
    when: withTab,
    run: () => nudgeTab(1),
  },
  {
    id: 'tab.up',
    title: 'Move tab up',
    group: 'Tabs',
    icon: ArrowLineUp,
    keys: 'Ctrl+Shift+PageUp',
    repeats: true,
    when: withTab,
    run: () => nudgeTab(-1),
  },
  {
    id: 'tab.showInFiles',
    title: 'Show this file in the sidebar',
    group: 'Tabs',
    icon: TreeView,
    when: () => inProject() && pathOfTab(activeTab()) !== null,
    run: () => {
      const path = pathOfTab(activeTab());
      if (!path) return;
      if (!state().sidebar.open || state().focusMode) toggleSidebar();
      showInFiles(path);
    },
  },

  {
    id: 'side.split',
    title: 'Open side by side',
    group: 'View',
    keys: 'Ctrl+\\',
    icon: Columns,
    when: withTab,
    run: () => {
      const tab = activeTab();
      if (tab) openView(tab.type, tab.params, { beside: true });
    },
  },
  {
    id: 'side.move',
    title: 'Move tab to the other side',
    group: 'View',
    icon: ArrowsLeftRight,
    when: () => withTab() && (state().panes.length > 1 || Object.keys(state().tabs).length > 1),
    run: () => {
      const tab = activeTab();
      if (tab) moveToOtherSide(tab.id);
    },
  },
  {
    id: 'side.left',
    title: 'Go to the left side',
    group: 'View',
    icon: ArrowLineLeft,
    keys: 'Ctrl+1',
    anywhere: true,
    when: inProject,
    run: () => focusSide(0),
  },
  {
    id: 'side.right',
    title: 'Go to the right side',
    group: 'View',
    icon: ArrowLineRight,
    keys: 'Ctrl+2',
    anywhere: true,
    when: withTwoSides,
    run: () => focusSide(1),
  },
  {
    id: 'side.next',
    title: 'Next part of the window',
    group: 'View',
    icon: Rows,
    keys: 'F6',
    anywhere: true,
    when: inProject,
    run: () => focusNextPart(1),
  },
  {
    id: 'side.previous',
    title: 'Previous part of the window',
    group: 'View',
    icon: Rows,
    keys: 'Shift+F6',
    anywhere: true,
    when: inProject,
    run: () => focusNextPart(-1),
  },
  {
    id: 'view.sidebar',
    title: 'Show or hide the sidebar',
    group: 'View',
    keys: 'Ctrl+B',
    icon: SidebarSimple,
    anywhere: true,
    when: inProject,
    run: toggleSidebar,
  },
  {
    id: 'view.right',
    title: 'Show or hide the right panel',
    group: 'View',
    icon: SidebarSimple,
    keys: 'Ctrl+J',
    anywhere: true,
    when: inProject,
    run: () => togglePanel('right'),
  },
  {
    id: 'view.focus',
    title: 'Focus mode: only the tab in front',
    group: 'View',
    keys: 'Shift+F11',
    icon: FrameCorners,
    anywhere: true,
    when: inProject,
    run: toggleFocusMode,
  },
  {
    id: 'view.fullscreen',
    title: 'Full screen',
    group: 'View',
    keys: 'F11',
    icon: CornersOut,
    anywhere: true,
    home: true,
    run: () => api.app.toggleFullscreen(),
  },
  {
    id: 'view.zoomIn',
    title: 'Zoom in',
    group: 'View',
    keys: 'Ctrl+=',
    icon: MagnifyingGlassPlus,
    anywhere: true,
    home: true,
    repeats: true,
    run: () => zoom('in'),
  },
  {
    id: 'view.zoomOut',
    title: 'Zoom out',
    group: 'View',
    keys: 'Ctrl+-',
    icon: MagnifyingGlassMinus,
    anywhere: true,
    home: true,
    repeats: true,
    run: () => zoom('out'),
  },
  {
    id: 'view.zoomReset',
    title: 'Normal zoom',
    group: 'View',
    icon: MagnifyingGlass,
    keys: 'Ctrl+0',
    anywhere: true,
    home: true,
    run: () => zoom('reset'),
  },

  {
    id: 'project.open',
    title: 'Open another folder',
    group: 'Project',
    keys: 'Ctrl+O',
    icon: FolderOpen,
    when: inProject,
    run: openAnotherFolder,
  },
  {
    id: 'project.close',
    title: 'Close project and go home',
    group: 'Project',
    keys: 'Ctrl+Shift+W',
    icon: House,
    when: inProject,
    run: goHome,
  },
];

export function moveToOtherSide(id: string) {
  const { panes } = state();
  const other = panes.find((p) => !p.tabs.includes(id));
  if (other) moveTab(id, other.id);
  else moveTab(id, { beside: 'right' });
}

/** Commands for the views and panels that areas registered: made here so every one has a shortcut. */
export function commandsForAreas(): Command[] {
  const views = allTiles().map(
    (view, index): Command => ({
      id: `${STAND_IN}${view.type}`,
      title: `Go to ${view.tile?.label ?? view.type}`,
      group: 'View',
      keys: index < 9 ? `Alt+${index + 1}` : undefined,
      icon: view.icon,
      when: inProject,
      run: () => {
        openView(view.type, view.tile?.params);
        focusFront();
      },
    }),
  );
  const panels = [...allPanels('right'), ...allPanels('bottom')].map(
    (panel): Command => ({
      id: `${STAND_IN}${panel.id}`,
      title: panel.title,
      group: 'View',
      keys: PANEL_KEYS[panel.id],
      icon: panel.icon,
      anywhere: panel.id in PANEL_KEYS,
      when: inProject,
      run: () => {
        togglePanel(panel.side, panel.id);
        focusPanel(panel.side);
      },
    }),
  );
  return [...views, ...panels];
}
const PANEL_KEYS: Record<string, string> = { terminal: 'Ctrl+`', chat: 'Ctrl+Shift+J' };

let registered = false;
/** Called once every area has registered its views, panels and commands. */
export function registerFrameCommands() {
  if (registered) return;
  registered = true;
  registerCommands(...withoutDoubles([...frameCommands, ...commandsForAreas()]));
}
/**
 * One command per thing. Where an area has its own for a view or panel, that one stays, and gets
 * the shortcut and the reach ours would have had if it came without.
 */
export function withoutDoubles(ours: Command[]): Command[] {
  const theirs = allCommands();
  const keysOfTheirs = new Set(theirs.map((c) => c.keys && normalKeys(c.keys)));
  const titles = new Set(theirs.map((c) => c.title.toLowerCase()));
  return ours.filter((command) => {
    if (!command.id.startsWith(STAND_IN)) return true;
    const own = ownCommandFor(command.id.slice(STAND_IN.length));
    if (own) {
      own.keys ??= command.keys;
      own.anywhere ??= command.anywhere;
      // Whoever asks for a view by name goes there, keyboard and all.
      const { run } = own;
      if (viewType(command.id.slice(STAND_IN.length))?.tile) {
        own.run = async () => {
          await run();
          focusFront();
        };
      }
      return false;
    }
    if (titles.has(command.title.toLowerCase())) return false;
    return !command.keys || !keysOfTheirs.has(normalKeys(command.keys));
  });
}
