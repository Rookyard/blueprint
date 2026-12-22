import path from 'node:path';
import { BrowserWindow, type BrowserWindowConstructorOptions, shell } from 'electron';
import { PRODUCT } from '../shared';

export const TITLE_BAR_HEIGHT = 40;

export function createWindow(
  bounds: Partial<Electron.Rectangle> & { maximized?: boolean } = {},
): BrowserWindow {
  const frame: BrowserWindowConstructorOptions =
    process.platform === 'win32'
      ? {
          titleBarStyle: 'hidden',
          titleBarOverlay: { color: '#0E1628', symbolColor: '#C9D5EC', height: TITLE_BAR_HEIGHT },
        }
      : process.platform === 'darwin'
        ? { titleBarStyle: 'hiddenInset' }
        : {};
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 860,
    minHeight: 560,
    ...bounds,
    title: PRODUCT.name,
    backgroundColor: '#0E1628',
    show: false,
    ...frame,
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
    },
  });
  if (bounds.maximized) window.maximize();
  window.once('ready-to-show', () => window.show());
  window.removeMenu();

  // The window only ever shows Blueprint. Links go to the person's own browser.
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, decide) => decide(false));

  const page = process.env.ELECTRON_RENDERER_URL;
  if (page) void window.loadURL(page);
  else void window.loadFile(path.join(import.meta.dirname, '../renderer/index.html'));
  return window;
}
