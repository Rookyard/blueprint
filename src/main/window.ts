import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, type BrowserWindowConstructorOptions, dialog, screen, shell } from 'electron';
import { PRODUCT } from '../shared';
import { startPage } from './locks';
import { parsePlace, placeWindow, SMALLEST, type WindowPlace } from './window-place';

export const TITLE_BAR_HEIGHT = 40;
/** How high macOS draws them. */
const TRAFFIC_LIGHT = 14;
const INK = { background: '#0E1628', symbols: '#C9D5EC' };

/** `quiet`: it gets ready, but someone else shows it. */
export function createWindow({ quiet = false } = {}): BrowserWindow {
  const place = readPlace();
  const screens = [screen.getPrimaryDisplay(), ...screen.getAllDisplays()].map((d) => d.workArea);
  const box = placeWindow(place, screens);
  const window = new BrowserWindow({
    ...box,
    minWidth: SMALLEST.width,
    minHeight: SMALLEST.height,
    title: PRODUCT.name,
    backgroundColor: INK.background,
    show: false,
    ...frameFor(process.platform),
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
    },
  });
  window.once('ready-to-show', () => {
    if (quiet) return;
    // Maximizing also shows the window, so it waits until there's something to see.
    if (place.maximized) window.maximize();
    window.show();
  });
  window.removeMenu();
  rememberPlace(window, place);
  surviveTrouble(window);
  if (!app.isPackaged) allowInspecting(window);

  // The window only ever shows Blueprint. Links go to the person's own browser.
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  void window.loadURL(startPage());
  return window;
}

/** Ctrl+Shift+I, only while developing. */
function allowInspecting(window: BrowserWindow) {
  window.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.control && input.shift && input.key === 'I') {
      window.webContents.toggleDevTools();
    }
  });
}

/** A Mac's red, yellow and green buttons, in the middle of a bar this high. */
export function trafficLights(barHeight: number): { x: number; y: number } {
  const inset = Math.max(6, Math.round((barHeight - TRAFFIC_LIGHT) / 2));
  return { x: inset, y: inset };
}

/** Our own title bar, with the system's own buttons on it. */
function frameFor(platform: NodeJS.Platform): BrowserWindowConstructorOptions {
  if (platform === 'darwin') {
    return {
      titleBarStyle: 'hiddenInset',
      titleBarOverlay: { height: TITLE_BAR_HEIGHT },
      trafficLightPosition: trafficLights(TITLE_BAR_HEIGHT),
    };
  }
  return {
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: INK.background, symbolColor: INK.symbols, height: TITLE_BAR_HEIGHT },
  };
}

const placeFile = () => path.join(app.getPath('userData'), 'data', 'window.json');
function readPlace(): WindowPlace {
  try {
    return parsePlace(JSON.parse(readFileSync(placeFile(), 'utf8')));
  } catch {
    // First start, or a damaged file. Either way the window opens in the middle.
    return parsePlace(null);
  }
}
function rememberPlace(window: BrowserWindow, first: WindowPlace) {
  let timer: NodeJS.Timeout | undefined;
  let last = JSON.stringify(first);
  const save = () => {
    clearTimeout(timer);
    if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return;
    const place: WindowPlace = { box: window.getNormalBounds(), maximized: window.isMaximized() };
    const text = JSON.stringify(place);
    if (text === last) return;
    last = text;
    try {
      const file = placeFile();
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(`${file}.new`, text);
      renameSync(`${file}.new`, file);
    } catch (error) {
      console.error("[window] couldn't remember where the window was", error);
    }
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  };
  for (const event of ['resize', 'move', 'maximize', 'unmaximize'] as const) {
    window.on(event as 'resize', soon);
  }
  window.on('close', save);
}

/** When the screen stops answering or crashes, say so and offer a way on. */
function surviveTrouble(window: BrowserWindow) {
  let asking = false;
  const ask = async (message: string, detail: string, buttons: [string, string]) => {
    if (asking || window.isDestroyed()) return 0;
    asking = true;
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning',
      title: PRODUCT.name,
      message,
      detail,
      buttons,
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    asking = false;
    return response;
  };
  window.on('unresponsive', async () => {
    const answer = await ask(
      `${PRODUCT.name} isn't answering`,
      'It may be busy with something big. Waiting is safe. Closing loses changes that are not saved yet.',
      ['Keep waiting', 'Close it'],
    );
    if (answer === 1 && !window.isDestroyed()) window.destroy();
  });
  // The page is asked before closing. If it's stuck or never started, nobody would answer.
  window.on('close', async () => {
    const alive = window.webContents.executeJavaScript(
      "document.getElementById('root')?.childElementCount ?? 0",
    );
    const late = new Promise((resolve) => setTimeout(resolve, 4000, 0));
    const parts = await Promise.race([alive, late]).catch(() => 0);
    if (parts || window.isDestroyed()) return;
    const answer = await ask(
      `${PRODUCT.name} isn't answering`,
      'Closing now loses changes that are not saved yet.',
      ['Keep waiting', 'Close it'],
    );
    if (answer === 1 && !window.isDestroyed()) window.destroy();
  });
  window.webContents.on('render-process-gone', async (_event, details) => {
    if (details.reason === 'clean-exit' || window.isDestroyed()) return;
    console.error(`[window] the screen stopped: ${details.reason} (${details.exitCode})`);
    const answer = await ask(
      `The ${PRODUCT.name} window stopped working`,
      'Your saved files are safe. Loading it again brings your project and tabs back.',
      ['Load it again', 'Close it'],
    );
    if (window.isDestroyed()) return;
    if (answer === 1) window.destroy();
    else window.webContents.reload();
  });
}
