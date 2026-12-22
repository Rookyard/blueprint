/** Owned by the `workspace` area, with packaging details from `windows`. */
import os from 'node:os';
import path from 'node:path';
import { app, type BrowserWindow, shell } from 'electron';
import type { AppApi, Project } from '../../shared';
import { AppError, toProjectPath } from '../../shared';
import { TITLE_BAR_HEIGHT } from '../window';

export function appService(
  window: () => BrowserWindow | null,
  project: () => Project | null,
  allowClose: () => void,
): AppApi {
  return {
    async info() {
      let suggestedName: string | null = null;
      try {
        const user = os.userInfo().username;
        if (/^\p{L}{2,20}$/u.test(user) && !/^(root|admin|administrator|user|runneradmin)$/i.test(user)) {
          suggestedName = user.charAt(0).toUpperCase() + user.slice(1);
        }
      } catch {
        // No account name, so nothing to suggest.
      }
      return {
        version: app.getVersion(),
        platform: process.platform as 'win32' | 'darwin' | 'linux',
        isPreview: false,
        suggestedName,
      };
    },
    async windowState() {
      const w = window();
      return {
        maximized: w?.isMaximized() ?? false,
        fullscreen: w?.isFullScreen() ?? false,
        focused: w?.isFocused() ?? false,
      };
    },
    async setTitleBar({ background, symbols }) {
      const color = /^#[0-9a-fA-F]{6}$/;
      if (!color.test(background) || !color.test(symbols)) return;
      const w = window();
      w?.setBackgroundColor(background);
      if (process.platform === 'win32') {
        w?.setTitleBarOverlay({ color: background, symbolColor: symbols, height: TITLE_BAR_HEIGHT });
      }
    },
    async toggleFullscreen() {
      const w = window();
      w?.setFullScreen(!w.isFullScreen());
    },
    async zoom(direction) {
      const contents = window()?.webContents;
      if (!contents) return 1;
      const level = direction === 'reset' ? 0 : contents.getZoomLevel() + (direction === 'in' ? 0.5 : -0.5);
      contents.setZoomLevel(Math.max(-2, Math.min(3, level)));
      return contents.getZoomFactor();
    },
    async openExternal(url) {
      const parsed = new URL(url);
      // A development server on this computer is the one address that's fine without https.
      const local = parsed.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(parsed.hostname);
      if (parsed.protocol !== 'https:' && !local)
        throw new AppError('not-allowed', 'Only secure web addresses can be opened.');
      await shell.openExternal(parsed.toString());
    },
    async revealInFolder(relative) {
      const open = project();
      if (!open) throw new AppError('no-project', 'Open a project first.');
      shell.showItemInFolder(path.join(open.root, ...toProjectPath(relative).split('/')));
    },
    async quit() {
      app.quit();
    },
    async confirmClose() {
      allowClose();
    },
  };
}
