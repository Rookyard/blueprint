import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { accelerator, type MenuState, menuTemplate } from './menu-template';

const keys = {
  'settings.open': 'Ctrl+,',
  'project.open': 'Ctrl+O',
  'project.new': null,
  'project.close': 'Ctrl+Shift+W',
  'project.list': null,
  'editor.save': 'Ctrl+S',
  'tab.close': 'Ctrl+W',
  'blueprint.show': 'Alt+1',
  'view.zoomIn': 'Ctrl+=',
};
const state = (change: Partial<MenuState> = {}): MenuState => ({
  window: { keys, views: [{ command: 'blueprint.show', label: 'Blueprint' }] },
  open: true,
  inProject: true,
  recent: [],
  developing: false,
  ...change,
});
const acts = () => ({ run: vi.fn(), openFolder: vi.fn() });
const all = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? all(item.submenu) : [])]);
const find = (items: MenuItemConstructorOptions[], label: string) =>
  all(items).find((item) => item.label === label);

describe('the menu at the top of the screen', () => {
  it('has everything a Mac needs for its own keys, before the window said anything', () => {
    const roles = all(menuTemplate(state({ window: null, open: false }), acts())).map((item) => item.role);
    for (const role of ['quit', 'hide', 'hideOthers', 'copy', 'cut', 'paste', 'selectAll', 'undo', 'redo'])
      expect(roles).toContain(role);
    for (const role of ['minimize', 'close', 'togglefullscreen']) expect(roles).toContain(role);
    expect(roles).not.toContain('toggleDevTools');
  });

  it("runs the window's own commands, with the keys the person has", () => {
    const did = acts();
    const save = find(menuTemplate(state(), did), 'Save');
    expect(save).toMatchObject({ accelerator: 'Cmd+S', enabled: true });
    save?.click?.(undefined as never, undefined, undefined as never);
    expect(did.run).toHaveBeenCalledWith('editor.save');
  });

  it('leaves out what the window does not have, without leaving a line behind', () => {
    const template = menuTemplate(state(), acts());
    expect(find(template, 'Check for Updates…')).toBeUndefined();
    for (const item of template) {
      if (!Array.isArray(item.submenu)) continue;
      const lines = item.submenu.map((one) => one.type === 'separator');
      expect(lines[0]).toBe(false);
      expect(lines.at(-1)).toBe(false);
      expect(lines.some((line, i) => line && lines[i + 1])).toBe(false);
    }
  });

  it('gives Cmd+W to the tab in a project and to the window at home, never to both', () => {
    const at = (template: MenuItemConstructorOptions[]) =>
      all(template)
        .filter((item) => item.accelerator === 'Cmd+W' && item.enabled)
        .map((item) => item.label);
    expect(at(menuTemplate(state(), acts()))).toEqual(['Close Tab']);
    expect(at(menuTemplate(state({ inProject: false }), acts()))).toEqual(['Close Window']);
  });

  it('can open a project when the window is closed, and not much else', () => {
    const template = menuTemplate(state({ open: false }), acts());
    expect(find(template, 'Open Folder…')?.enabled).toBe(true);
    expect(find(template, 'Save')?.enabled).toBe(false);
    expect(find(template, 'Zoom In')?.enabled).toBe(false);
  });

  it('tells two projects of one name apart', () => {
    const recent = [
      { id: '1', name: 'shop', root: '/Users/sam/work/shop' },
      { id: '2', name: 'shop', root: '/Users/sam/old/shop' },
      { id: '3', name: 'kettle', root: '/Users/sam/kettle' },
    ];
    const did = acts();
    const open = find(menuTemplate(state({ recent }), did), 'Open Recent');
    const items = open?.submenu as MenuItemConstructorOptions[];
    expect(items.slice(0, 3).map((i) => i.label)).toEqual(['shop (work)', 'shop (old)', 'kettle']);
    items[1]?.click?.(undefined as never, undefined, undefined as never);
    expect(did.openFolder).toHaveBeenCalledWith('/Users/sam/old/shop');
  });
});

it('writes shortcuts the way a menu wants them, and leaves out the ones it would take from typing', () => {
  expect(accelerator('Ctrl+Shift+P')).toBe('Cmd+Shift+P');
  expect(accelerator('Alt+Left')).toBe('Alt+Left');
  expect(accelerator('Ctrl+=')).toBe('Cmd+=');
  expect(accelerator('Ctrl+Enter')).toBe('Cmd+Return');
  expect(accelerator('F3')).toBe('F3');
  expect(accelerator('Ctrl+\\')).toBe('Cmd+\\');
  for (const keys of ['Delete', 'Shift+A', 'Ctrl+Nonsense', '', null, undefined, 'Hyper+A'])
    expect(accelerator(keys)).toBeUndefined();
});
