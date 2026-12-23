/** What the window asks of the desktop itself: its size, the clipboard, links and the version. */
import os from 'node:os';
import path from 'node:path';
import { app, type BrowserWindow, shell } from 'electron';
import type { AppApi, MenuBarInput, Project } from '../../shared';
import { AppError, toProjectPath } from '../../shared';
import type { FirstOpening } from '../first-opening';
import { TITLE_BAR_HEIGHT, trafficLights } from '../window';
import { hours24 } from './date-habits';

export function appService(
  window: () => BrowserWindow | null,
  project: () => Project | null,
  allowClose: () => void,
  menu?: (input: MenuBarInput) => void,
  film?: Pick<FirstOpening, 'playing' | 'play' | 'behind'>,
): AppApi {
  /** What the title bar looks like now. Parts that a call leaves out stay as they were. */
  const bar = { background: '#0E1628', symbols: '#C9D5EC', height: TITLE_BAR_HEIGHT, seeThrough: false };
  const paintBar = () => {
    const w = window();
    if (!w) return;
    w.setBackgroundColor(bar.background);
    // The buttons don't grow with zoom, but the bar they sit in does.
    const height = Math.round(bar.height * w.webContents.getZoomFactor());
    if (process.platform === 'darwin') return w.setWindowButtonPosition(trafficLights(height));
    w.setTitleBarOverlay({
      color: bar.seeThrough ? '#00000000' : bar.background,
      symbolColor: bar.symbols,
      height,
    });
  };
  return {
    async menuBar(input) {
      menu?.(input);
    },
    async playFirstOpening() {
      film?.play();
    },
    async behindFirstOpening() {
      await film?.behind();
    },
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
        region: app.getSystemLocale() || undefined,
        hours24: await hours24(),
        home: os.homedir(),
        firstOpening: film?.playing ?? false,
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
    async setTitleBar({ background, symbols, height, seeThrough }) {
      const color = /^#[0-9a-fA-F]{6}$/;
      if (!color.test(background) || !color.test(symbols)) return;
      bar.background = background;
      bar.symbols = symbols;
      if (typeof height === 'number' && height >= 24 && height <= 120) bar.height = height;
      if (typeof seeThrough === 'boolean') bar.seeThrough = seeThrough;
      paintBar();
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
      paintBar();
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
