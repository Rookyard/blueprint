/** Keeps the Mac's menu at the top of the screen, and the one on the Dock icon, up to date. */
import { app, Menu } from 'electron';
import type { MenuBarInput } from '../shared';
import { type MenuActs, type MenuState, menuTemplate, recentItems } from './menu-template';

export function createMenu(acts: MenuActs) {
  const state: MenuState = {
    window: null,
    open: false,
    inProject: false,
    recent: [],
    developing: !app.isPackaged,
  };
  let last = '';
  const draw = () => {
    const template = menuTemplate(state, acts);
    // Setting it closes a menu that's open, so only when something is different.
    const now = JSON.stringify(template);
    if (now === last) return;
    last = now;
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    app.dock?.setMenu(Menu.buildFromTemplate(recentItems(state.recent, acts)));
  };
  draw();
  return {
    show(change: Partial<Omit<MenuState, 'developing'>>) {
      Object.assign(state, change);
      draw();
    },
    /** What the window sent, taken with care: it's only ever shown and handed back. */
    fill({ keys, views }: MenuBarInput) {
      const text = (value: unknown) => typeof value === 'string' && value.length <= 80;
      state.window = {
        keys: Object.fromEntries(
          Object.entries(keys ?? {}).filter(([id, value]) => text(id) && (value === null || text(value))),
        ),
        views: (Array.isArray(views) ? views : [])
          .filter((view) => text(view?.command) && text(view?.label))
          .slice(0, 30),
      };
      draw();
    },
  };
}
