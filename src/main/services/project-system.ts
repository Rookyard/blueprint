/** What opening projects needs from Windows: folder pickers, known places and Explorer. */
import path from 'node:path';
import { app, BrowserWindow, dialog, shell } from 'electron';
import type { KnownPlaces } from './project-paths';

export interface ProjectSystem {
  platform: NodeJS.Platform;
  places(): KnownPlaces;
  documents(): string;
  /** The practice project that ships with the app. It gets copied, never opened in place. */
  sample(): string;
  pick(options: { title: string; button: string; startIn?: string }): Promise<string | null>;
  showInExplorer(folder: string): void;
  trash(file: string): Promise<void>;
}

const known = (name: Parameters<typeof app.getPath>[0]): string | null => {
  try {
    return app.getPath(name);
  } catch {
    // Windows can be set up without one of these folders.
    return null;
  }
};

export const electronSystem = (): ProjectSystem => ({
  platform: process.platform,
  places() {
    const named = [
      { name: 'Documents', path: known('documents') },
      { name: 'Desktop', path: known('desktop') },
      { name: 'Downloads', path: known('downloads') },
    ];
    const system = ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData'];
    const onMac = ['/System', '/Library', '/Applications', '/usr', '/bin', '/sbin'];
    return {
      home: app.getPath('home'),
      named: named.flatMap((place) => (place.path ? [{ name: place.name, path: place.path }] : [])),
      system:
        process.platform === 'win32'
          ? system.flatMap((name) => process.env[name] ?? [])
          : process.platform === 'darwin'
            ? onMac
            : [],
    };
  },
  documents: () => known('documents') ?? app.getPath('home'),
  sample: () =>
    app.isPackaged
      ? path.join(process.resourcesPath, 'sample', 'kettle')
      : path.join(app.getAppPath(), 'resources', 'sample', 'kettle'),
  async pick({ title, button, startIn }) {
    const options: Electron.OpenDialogOptions = {
      title,
      buttonLabel: button,
      defaultPath: startIn,
      properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
    };
    // Tied to the window, so the picker can't end up behind it.
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
    return result.canceled ? null : (result.filePaths[0] ?? null);
  },
  showInExplorer: (folder) => shell.showItemInFolder(folder),
  trash: (file) => shell.trashItem(file),
});
