import { promises as fs } from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow, Menu } from 'electron';
import { agentParts } from '../bridge/desktop';
import { AgentsService } from '../core/agents/service';
import { Emitter } from '../core/emitter';
import type { Project } from '../shared';
import { PRODUCT } from '../shared';
import { createAgentHost } from './agents/host';
import { commandRunner } from './agents/runner';
import { diskCopies } from './copies';
import { CrashLog } from './crash-log';
import { createDebugService } from './debug/service';
import { createGitService } from './git/service';
import { closeLocks, prepareLocks } from './locks';
import { DiskFolder } from './platform/disk';
import { sender, serveApi } from './rpc';
import { appService } from './services/app';
import { ProjectsService } from './services/projects';
import { followScale, SettingsService } from './services/settings';
import { createTerminalService } from './terminal/service';
import { createUpdatesService } from './updates/service';
import { createWindow } from './window';

let window: BrowserWindow | null = null;
let mayClose = false;
let current: Project | null = null;

// Tests run several copies side by side, each with its own data folder.
if (process.env.BLUEPRINT_DATA) app.setPath('userData', process.env.BLUEPRINT_DATA);
if (process.env.BLUEPRINT_DOCUMENTS) app.setPath('documents', process.env.BLUEPRINT_DOCUMENTS);

app.setName(PRODUCT.name);
app.setAppUserModelId(PRODUCT.appId);
Menu.setApplicationMenu(null);
prepareLocks();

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
    if (window?.isMinimized()) window.restore();
    window?.focus();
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
  });
  emitter.on('projects:closed', () => {
    current = null;
  });

  const settings = new SettingsService(data, emitter);
  const projects = new ProjectsService(data, path.join(dataRoot, 'data'), emitter, () => settings.now());
  await Promise.all([settings.load(), projects.load()]);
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

  const root = () => current?.root ?? null;
  const git = createGitService({ emitter, project: () => projects.active(), root });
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
          window?.close();
        },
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

  window = createWindow();
  followScale(window.webContents, emitter, () => settings.now());
  const report = () => {
    if (!window) return;
    emitter.emit('app:window-state', {
      maximized: window.isMaximized(),
      fullscreen: window.isFullScreen(),
      focused: window.isFocused(),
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
    window.on(event as 'focus', report);
  }
  window.on('close', (event) => {
    if (mayClose || window?.webContents.isCrashed()) return;
    event.preventDefault();
    // They stayed when a new version asked, so this is an ordinary goodbye.
    closing?.(false);
    closing = null;
    emitter.emit('app:before-close', { reason: 'window' });
  });
  window.on('closed', () => {
    window = null;
  });
  app.on('will-quit', () => {
    terminal.closeAll();
    void debug.stopAll();
    void git.stop();
  });
  updates.begin();
  app.on('window-all-closed', () => {
    void projects.close().finally(() => app.quit());
  });
}
