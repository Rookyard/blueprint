/**
 * What's in the menu at the top of a Mac's screen. Copy, paste, hide and quit only work there because
 * these items exist. Everything else runs the window's own commands, with the keys the person has now.
 */
import type { MenuItemConstructorOptions } from 'electron';
import { type MenuBarInput, PRODUCT, type RecentProject } from '../shared';

export interface MenuState {
  /** Null until the window has said what it can do. */
  window: MenuBarInput | null;
  /** The window is open. A Mac app goes on without one. */
  open: boolean;
  inProject: boolean;
  recent: Array<Pick<RecentProject, 'id' | 'name' | 'root'>>;
  developing: boolean;
}
export interface MenuActs {
  /** Runs one of the window's commands. Without a window, one is opened first. */
  run(id: string): void;
  openFolder(root: string): void;
}
const MOST_RECENT = 10;

/** `Ctrl+Shift+P`, as shortcuts are written here, is Cmd, Shift and P on a Mac. Null when a menu can't have it. */
export function accelerator(keys: string | null | undefined): string | undefined {
  if (!keys) return undefined;
  const parts =
    keys === '+' || keys.endsWith('++') ? [...keys.slice(0, -2).split('+'), '='] : keys.split('+');
  const key = parts.pop() ?? '';
  const names: Record<string, string> = {
    ctrl: 'Cmd',
    cmd: 'Cmd',
    alt: 'Alt',
    shift: 'Shift',
    control: 'Ctrl',
  };
  const held = parts.filter(Boolean).map((part) => names[part.toLowerCase()]);
  const known =
    /^([A-Z0-9`\-=[\]\\;',./]|F\d{1,2}|Left|Right|Up|Down|Enter|Space|Tab|PageUp|PageDown|Home|End)$/;
  if (!known.test(key) || held.includes(undefined)) return undefined;
  // A key by itself writes something, and the menu would take it away from whoever is typing.
  if (!/^F\d/.test(key) && !held.some((part) => part !== 'Shift')) return undefined;
  return [...held, key === 'Enter' ? 'Return' : key].join('+');
}

export function menuTemplate(state: MenuState, acts: MenuActs): MenuItemConstructorOptions[] {
  const keys = state.window?.keys ?? {};
  /** The first of these commands that exists. A part of the app that isn't there has no item either. */
  const command = (
    label: string,
    ids: string | string[],
    { home = false, ...more }: { home?: boolean } & MenuItemConstructorOptions = {},
  ): MenuItemConstructorOptions[] => {
    const id = [ids].flat().find((one) => one in keys);
    if (id === undefined) return [];
    return [
      {
        label,
        id,
        accelerator: accelerator(keys[id]),
        enabled: home || (state.open && state.inProject),
        click: () => acts.run(id),
        ...more,
      },
    ];
  };
  const line: MenuItemConstructorOptions = { type: 'separator' };
  const home = { home: true };
  const tabsCanClose = state.open && state.inProject;

  return tidy([
    {
      label: PRODUCT.name,
      submenu: [
        { role: 'about' },
        ...command('Check for Updates…', ['updates.look', 'updates.check'], home),
        line,
        ...command('Settings…', 'settings.open', home),
        ...command('Keyboard Shortcuts…', 'settings.keys', home),
        line,
        { role: 'services' },
        line,
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        line,
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        ...command('New Project…', 'project.new', home),
        ...command('Open Folder…', 'project.open', home),
        {
          label: 'Open Recent',
          enabled: state.recent.length > 0,
          submenu: [
            ...recentItems(state.recent, acts),
            line,
            ...command('Show All Projects…', 'project.list', home),
          ],
        },
        line,
        ...command('New File…', 'files.new-file'),
        ...command('New Folder…', 'files.new-folder'),
        line,
        ...command('Save', 'editor.save'),
        ...command('Save All', 'editor.saveAll'),
        line,
        ...command('Close Tab', 'tab.close'),
        ...command('Close Project', 'project.close'),
        {
          role: 'close',
          label: 'Close Window',
          // Cmd+W closes the tab in front. At home there are none, so it closes the window, as in any app.
          accelerator: tabsCanClose ? 'Cmd+Alt+W' : 'Cmd+W',
          enabled: state.open,
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        line,
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'delete' },
        { role: 'selectAll' },
        line,
        ...command('Find…', 'editor.find'),
        ...command('Replace…', 'editor.replace'),
        ...command('Find Next', 'editor.findNext'),
        ...command('Find Previous', 'editor.findPrevious'),
        ...command('Search in Files…', 'files.search'),
      ],
    },
    {
      label: 'View',
      submenu: [
        ...(state.window?.views ?? []).flatMap(({ command: id, label }) => command(label, id)),
        line,
        ...command('Show or Hide the Sidebar', 'view.sidebar'),
        ...command('Show or Hide the Right Panel', 'view.right'),
        ...command('Focus Mode', 'view.focus'),
        line,
        ...command('Zoom In', 'view.zoomIn', { enabled: state.open }),
        ...command('Zoom Out', 'view.zoomOut', { enabled: state.open }),
        ...command('Actual Size', 'view.zoomReset', { enabled: state.open }),
        line,
        { role: 'togglefullscreen' },
        ...(state.developing ? [{ role: 'toggleDevTools' } as const] : []),
      ],
    },
    {
      label: 'Go',
      submenu: [
        ...command('Back', 'go.back'),
        ...command('Forward', 'go.forward'),
        line,
        ...command('File or Function…', 'go.anywhere'),
        ...command('Line…', ['frame.line', 'editor.goToLine']),
        ...command('Definition', 'editor.definition'),
        line,
        ...command('Next Problem', 'editor.nextProblem'),
        ...command('Previous Problem', 'editor.previousProblem'),
        line,
        ...command('Run a Command…', 'go.command', { enabled: state.open }),
      ],
    },
    {
      label: 'Window',
      role: 'window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, line, { role: 'front' }],
    },
    {
      label: 'Help',
      role: 'help',
      submenu: [
        ...command('Show Me Around', ['walkthrough.start', 'walkthrough.show', 'walkthrough.again']),
        ...command('Open the Practice Project', 'project.practice', home),
        ...command('Go Through Setup Again', 'setup.again', home),
      ],
    },
  ]);
}

/** Two projects with one name get their folder beside it. */
export function recentItems(
  recent: MenuState['recent'],
  { openFolder }: Pick<MenuActs, 'openFolder'>,
): MenuItemConstructorOptions[] {
  const shown = recent.slice(0, MOST_RECENT);
  return shown.map(({ name, root }) => {
    const twin = shown.some((other) => other.name === name && other.root !== root);
    const folder = root.split('/').at(-2);
    return { label: twin && folder ? `${name} (${folder})` : name, click: () => openFolder(root) };
  });
}

/** No line at the top or the bottom, none after another, and no menu with nothing in it. */
function tidy(items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.flatMap((item) => {
    if (!Array.isArray(item.submenu)) return [item];
    const inside = tidy(item.submenu).filter(
      ({ type }, i, all) =>
        type !== 'separator' || (i > 0 && i < all.length - 1 && all[i - 1]?.type !== 'separator'),
    );
    return inside.length === 0 ? [] : [{ ...item, submenu: inside }];
  });
}
