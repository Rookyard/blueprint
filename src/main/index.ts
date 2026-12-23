import { promises as fs } from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow, Menu } from 'electron';
import { agentParts } from '../bridge/desktop';
import { AgentsService } from '../core/agents/service';
import { Emitter } from '../core/emitter';
import type { Project } from '../shared';
import { isMac, PRODUCT } from '../shared';
import { createAgentHost } from './agents/host';
import { commandRunner } from './agents/runner';
import { diskCopies } from './copies';
import { CrashLog } from './crash-log';
import { createDebugService } from './debug/service';
import { FirstOpening } from './first-opening';
import { createGitService } from './git/service';
import { closeLocks, prepareLocks } from './locks';
import { createMenu } from './menu';
import { DiskFolder } from './platform/disk';
import { sender, serveApi } from './rpc';
import { appService } from './services/app';
import { ProjectsService } from './services/projects';
import { followScale, SettingsService } from './services/settings';
import { openStage, serveStage } from './stage-window';
import { createTerminalService } from './terminal/service';
import { createUpdatesService } from './updates/service';
import { createWindow } from './window';

let window: BrowserWindow | null = null;
let mayClose = false;
/** The whole app was asked to stop. On a Mac, closing the window alone doesn't do that. */
let quitting = false;
let current: Project | null = null;

// Tests run several copies side by side, each with its own data folder.
if (process.env.BLUEPRINT_DATA) app.setPath('userData', process.env.BLUEPRINT_DATA);
if (process.env.BLUEPRINT_DOCUMENTS) app.setPath('documents', process.env.BLUEPRINT_DOCUMENTS);

app.setName(PRODUCT.name);
app.setAppUserModelId(PRODUCT.appId);
if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
prepareLocks();

/** Folders dropped on the app's icon. The first one can come before the app is ready for it. */
const dropped: string[] = [];
let openDropped = (at: string) => void dropped.push(at);
app.on('open-file', (event, at) => {
  event.preventDefault();
  openDropped(at);
});
/** Shows the window, wherever it went. A Mac app may not have one. */
let reveal = () => {};

const crashes = new CrashLog({
  folder: path.join(app.getPath('userData'), 'crashes'),
  version: app.getVersion(),
});
process.on('uncaughtException', (error) => {
  console.error(error);
  crashes.add('The main program hit a problem nobody caught.', error);
});
process.on('unhandledRejection', (error) => {
  console.error(error);
  crashes.add('Something in the main program failed quietly.', error);
});
app.on('render-process-gone', (_event, _contents, { reason, exitCode }) => {
  if (reason !== 'clean-exit') crashes.add(`The window stopped: ${reason} (${exitCode}).`);
});
app.on('child-process-gone', (_event, { type, reason, exitCode }) => {
  // Helpers are killed on purpose when the app closes.
  if (reason !== 'clean-exit' && reason !== 'killed')
    crashes.add(`A helper process stopped: ${type}, ${reason} (${exitCode}).`);
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    reveal();
  });
  void app.whenReady().then(start);
}

async function start() {
  closeLocks();
  const dataRoot = app.getPath('userData');
  await fs.mkdir(path.join(dataRoot, 'data'), { recursive: true });
  const data = new DiskFolder(path.join(dataRoot, 'data'));
  const emitter = new Emitter();
  const send = sender(() => window?.webContents ?? null);
  const forward = emitter.emit;
  emitter.emit = (event, payload) => {
    forward(event, payload);
    send(event, payload);
  };
  emitter.on('projects:opened', (project) => {
    current = project;
    menu?.show({ inProject: true });
  });
  emitter.on('projects:closed', () => {
    current = null;
    menu?.show({ inProject: false });
  });

  const settings = new SettingsService(data, emitter);
  const projects = new ProjectsService(data, path.join(dataRoot, 'data'), emitter, () => settings.now());
  await Promise.all([settings.load(), projects.load()]);
  /** The very first start takes over the whole screen. */
  const film = new FirstOpening({
    open: () => (window ? openStage(window) : null),
    show: (how) => {
      if (!window || window.isDestroyed()) return;
      if (how === 'front') {
        window.webContents.setBackgroundThrottling(true);
        window.show();
        window.focus();
      } else if (!window.isVisible()) window.showInactive();
    },
    inUse: () => window?.isFocused() ?? false,
  });
  serveStage(
    film,
    () => window,
    () => settings.now(),
  );
  const terminal = createTerminalService(emitter, () => current?.root ?? null, {
    version: app.getVersion(),
  });
  const agents = new AgentsService(
    createAgentHost(data, { terminal, version: app.getVersion(), ...agentParts(commandRunner) }),
    emitter,
    () => settings.now(),
    () => projects.active(),
    diskCopies,
  );

  /** On a Mac: for the window, once it listens. It's opened when there isn't one. */
  const waiting: Array<() => void> = [];
  let listening = false;
  const tellWindow = (tell: () => void) => {
    reveal();
    if (listening) tell();
    else waiting.push(tell);
  };
  const openFolder = async (at: string) => {
    const file = await fs.stat(at).then(
      (stat) => stat.isFile(),
      () => false,
    );
    tellWindow(() => emitter.emit('app:open-folder', { root: file ? path.dirname(at) : at }));
  };
  const menu = isMac
    ? createMenu({
        run: (id) => tellWindow(() => emitter.emit('app:command', { id })),
        openFolder: (at) => void openFolder(at),
      })
    : null;
  if (menu) {
    const showRecent = (list: Awaited<ReturnType<typeof projects.recent>>) =>
      menu.show({ recent: list.filter((one) => one.exists) });
    emitter.on('projects:recent-changed', showRecent);
    void projects.recent().then(showRecent);
  }

  const root = () => current?.root ?? null;
  const git = createGitService({
    emitter,
    project: () => projects.active(),
    root,
    data,
    ask: (agentId, text) => agents.askOnce({ agentId, text, otherwise: 'write the message yourself' }),
    mayFetch: () => settings.now().git.fetch,
  });
  const debug = createDebugService({
    emitter,
    project: () => projects.active(),
    root,
    settings: () => settings.now(),
    data,
  });
  /** Someone waits to hear whether the app really closes. */
  let closing: ((yes: boolean) => void) | null = null;
  const updates = createUpdatesService({
    emitter,
    settings: () => settings.now(),
    data,
    root,
    close: () =>
      new Promise((resolve) => {
        closing?.(false);
        closing = resolve;
        emitter.emit('app:before-close', { reason: 'update' });
      }),
    leave: async () => {
      window?.close();
      await projects.close();
    },
  });
  projects.comeBackTo(await updates.comeBack());

  /** Calls whichever project is open at that moment. */
  const live = <T extends object>(pick: () => T): T =>
    new Proxy({} as T, {
      get:
        (_target, method) =>
        async (...args: unknown[]) => {
          const target = pick() as Record<PropertyKey, (...a: unknown[]) => unknown>;
          return target[method]?.(...args);
        },
    });

  serveApi(
    {
      app: appService(
        () => window,
        () => current,
        () => {
          mayClose = true;
          if (closing) return closing(true);
          quitting = leaving;
          window?.close();
        },
        (input) => {
          menu?.fill(input);
          listening = true;
          for (const tell of waiting.splice(0)) tell();
        },
        film,
      ),
      settings,
      projects,
      files: live(() => projects.need().files),
      graph: live(() => projects.need().graph),
      history: live(() => projects.need().history),
      notes: live(() => projects.need().notes),
      agents,
      terminal,
      git,
      debug,
      updates,
    },
    () => window?.webContents ?? null,
  );

  /** What the question about unsaved work is for: closing the window, or stopping altogether. */
  let leaving = false;
  const openWindow = ({ first = false } = {}) => {
    const opened = createWindow({ quiet: first });
    window = opened;
    mayClose = false;
    followScale(opened.webContents, emitter, () => settings.now());
    const report = () => {
      if (opened.isDestroyed()) return;
      emitter.emit('app:window-state', {
        maximized: opened.isMaximized(),
        fullscreen: opened.isFullScreen(),
        focused: opened.isFocused(),
      });
    };
    for (const event of [
      'maximize',
      'unmaximize',
      'focus',
      'blur',
      'enter-full-screen',
      'leave-full-screen',
    ] as const) {
      opened.on(event as 'focus', report);
    }
    opened.on('close', (event) => {
      // What it may ask now has to be seen.
      film.end();
      if (mayClose || opened.webContents.isCrashed()) return;
      event.preventDefault();
      // Asked for each time: someone who stayed after "quit" may only want the window gone later.
      leaving = quitting;
      quitting = false;
      // Command+Q also reaches an app that's hidden or in the Dock, where nobody would see the question.
      if (isMac && (opened.isMinimized() || !opened.isVisible())) reveal();
      // They stayed when a new version asked, so this is an ordinary goodbye.
      closing?.(false);
      closing = null;
      emitter.emit('app:before-close', { reason: leaving ? 'quit' : 'window' });
    });
    opened.on('closed', () => {
      film.end();
      film.forget();
      window = null;
      listening = false;
      menu?.show({ open: false });
    });
    menu?.show({ open: true });
  };
  reveal = () => {
    film.end();
    if (!window) return openWindow();
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };
  const first = settings.firstStart && settings.now().appearance.opening !== 'never';
  openWindow({ first });
  if (first) {
    film.play();
    // Only once, also when they close the app before they answered anything.
    void settings.update({}).catch(() => {});
  }
  openDropped = (at) => void openFolder(at);
  for (const at of dropped.splice(0)) openDropped(at);
  // A click on the Dock icon.
  app.on('activate', () => {
    if (!window) openWindow();
  });
  app.on('before-quit', () => {
    film.end();
    quitting = true;
  });

  let putAway = false;
  const finish = () => {
    // Whatever git is changing in the project right now gets to its end first.
    const close = () => projects.close();
    void git
      .stop()
      .then(close, close)
      .finally(() => {
        putAway = true;
        app.quit();
      });
  };
  app.on('will-quit', (event) => {
    // On a Mac, the app can be stopped long after its window was closed, with the project still open.
    if (!putAway && projects.active()) {
      event.preventDefault();
      return finish();
    }
    terminal.closeAll();
    void debug.stopAll();
  });
  updates.begin();
  app.on('window-all-closed', () => {
    // A Mac app goes on without a window: agents keep working, and the Dock icon brings it back.
    if (!isMac || quitting) finish();
  });
}
