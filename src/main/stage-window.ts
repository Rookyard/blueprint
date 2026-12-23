/** The window that covers a whole screen for the film of the very first start. */
import path from 'node:path';
import { app, BrowserWindow, ipcMain, powerMonitor, screen } from 'electron';
import { isMac, PRODUCT, type Settings } from '../shared';
import { STAGE_NEWS, type StageInfo, type StageNews } from '../shared/stage';
import type { FirstOpening, StageWindow } from './first-opening';
import { startPage } from './locks';

/** How round the system draws a window's corners. */
const CORNER: Partial<Record<NodeJS.Platform, number>> = { darwin: 10, win32: 8 };

const screenOf = (window: BrowserWindow) => screen.getDisplayMatching(window.getBounds());

/** Over the screen the app's window is on. The others stay as they are. */
export function openStage(over: BrowserWindow): StageWindow {
  const { bounds } = screenOf(over);
  const stage = new BrowserWindow({
    ...bounds,
    title: PRODUCT.name,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    roundedCorners: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    acceptFirstMouse: true,
    // macOS would push a window out from under its menu bar.
    enableLargerThanScreen: true,
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/stage.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  // Over the menu bar, the Dock and the taskbar, without the system's own full screen and its slide.
  stage.setAlwaysOnTop(true, 'screen-saver');
  // Between screens with different scaling, Windows gets a new window's size wrong the first time.
  stage.setBounds(bounds);
  over.webContents.setBackgroundThrottling(false);
  stage.once('ready-to-show', () => {
    if (stage.isDestroyed()) return;
    stage.show();
    if (isMac) app.focus({ steal: true });
    stage.focus();
  });
  void stage.loadURL(startPage('stage.html')).catch(() => {});
  return stage;
}

/** Answers the film's page, and only that one. */
export function serveStage(film: FirstOpening, window: () => BrowserWindow | null, settings: () => Settings) {
  ipcMain.handle('stage-info', (event): StageInfo | null => {
    const over = window();
    if (!film.owns(event.sender) || !over) return null;
    const { bounds } = screenOf(over);
    const { theme, hours, motion, liveArt } = settings().appearance;
    // The page itself, without the frame the system may put around it.
    const at = over.getContentBounds();
    const filled = over.isMaximized() || over.isFullScreen();
    return {
      screen: { width: bounds.width, height: bounds.height },
      window: {
        x: at.x - bounds.x,
        y: at.y - bounds.y,
        width: at.width,
        height: at.height,
        corner: filled ? 0 : (CORNER[process.platform] ?? 0),
      },
      appearance: { theme, hours, motion, liveArt },
    };
  });
  ipcMain.on('stage', (event, news: StageNews) => {
    if (film.owns(event.sender) && STAGE_NEWS.includes(news)) film.hear(news);
  });
  // Nobody wants to come back to the rest of it.
  powerMonitor.on('suspend', () => film.end());
  powerMonitor.on('lock-screen', () => film.end());
  // A screen that came, went or changed: nobody knows where the window is now.
  screen.on('display-removed', () => film.end());
  screen.on('display-metrics-changed', (_event, _display, changed) => {
    // A taskbar that hides itself changes only the room for windows.
    if (changed.some((what) => what !== 'workArea')) film.end();
  });
}
