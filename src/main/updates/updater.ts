/**
 * Finds, downloads, checks and installs new versions with electron-updater, which is only loaded once
 * the app really looks. Everything that decides when that happens is in `service.ts`.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { AppUpdater, NsisUpdater } from 'electron-updater';
import { AppError, PRODUCT } from '../../shared';
import { plainNotes } from './words';

export interface NewVersion {
  version: string;
  notes?: string;
  size?: number;
}
export interface Updater {
  /** Null when this is the newest one. */
  look(): Promise<NewVersion | null>;
  /** Downloads what `look` found and checks it. `part` goes from 0 to 1. */
  get(part: (part: number) => void, stop: AbortSignal): Promise<void>;
  /**
   * The very last thing the app does: the new version goes in once it's gone. With `again` it starts
   * afterwards.
   */
  install(again: boolean): void;
  /** Where the system does all of that itself: quits, swaps the app and starts it. */
  restart?(): void;
}

/** Without an answer for this long, it counts as no connection. */
const PATIENCE = 60_000;
/** GitHub needs to know what to send, not who's asking. Chromium would add the person's languages. */
const HEADERS = { 'User-Agent': PRODUCT.name, 'Accept-Language': 'en' };

/**
 * electron-updater gives every computer a number of its own and sends it along, for makers who let new
 * versions out bit by bit. We don't, so nothing of the kind is made or sent.
 */
export function nameless(updater: AppUpdater) {
  const inside = updater as unknown as {
    stagingUserIdPromise: { value: Promise<string> };
    computeFinalHeaders(headers: Record<string, string>): Record<string, string>;
  };
  inside.stagingUserIdPromise = { value: Promise.resolve('') };
  inside.computeFinalHeaders = (headers) => {
    const { 'x-user-staging-id': _nobody, ...rest } = headers;
    return { ...rest, ...HEADERS };
  };
  updater.requestHeaders = HEADERS;
}

/** The choices that are the same everywhere. */
export function prepare(updater: AppUpdater, log: ((line: string) => void) | null) {
  nameless(updater);
  updater.autoDownload = false;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.disableWebInstaller = true;
  updater.logger = log && {
    info: (m) => log(`info  ${m}`),
    warn: (m) => log(`warn  ${m}`),
    error: (m) => log(`error ${m}`),
  };
}

interface Kind {
  updater: AppUpdater;
  /** Where downloads are kept until they're installed. */
  downloads?: () => Promise<string | null>;
  install: (again: boolean) => void;
  restart?: () => void;
  /** After the download: anything the system still has to do before it can go in. */
  settle?: () => Promise<void>;
}

/** The parts of an updater that are the same on every system. */
export function wrap(make: () => Kind): Updater {
  let kind = make();
  let size: number | undefined;
  return {
    async look() {
      const looking = kind.updater.checkForUpdates();
      const result = await Promise.race([looking, late(PATIENCE)]).catch((error) => {
        // One that never answers would hand its silence on to the next look.
        looking.catch(() => {});
        if (error instanceof AppError) kind = make();
        throw error;
      });
      if (!result?.isUpdateAvailable) return null;
      const { version, files, releaseNotes } = result.updateInfo;
      // The version becomes part of an address and of a file name.
      if (!/^\d+\.\d+\.\d+[\w.+-]*$/.test(version)) throw new Error(`Not a version: ${version}`);
      const mine = files.filter((f) => f.url.endsWith('.exe') || f.url.endsWith('.zip'));
      const [only] = mine;
      size = mine.length === 1 ? only?.size : undefined;
      return { version, notes: plainNotes(releaseNotes), size };
    },
    async get(part, stop) {
      const { CancellationToken } = await import('electron-updater');
      const token = new CancellationToken();
      const folder = await kind.downloads?.();
      if (folder) await sweep(folder);
      let why: Error | null = null;
      const end = (error: Error) => {
        why ??= error;
        token.cancel();
      };
      // Not every server says how much it sends. What arrives on the disk is the truth.
      let arrived = 0;
      let heard = Date.now();
      const watch = setInterval(async () => {
        const now = folder ? await halfIn(folder) : 0;
        if (now !== arrived) heard = Date.now();
        arrived = now;
        // More than was announced could fill the disk before the check at the end.
        if (size && now > size) end(new Error('ERR_TOO_MUCH'));
        else if (Date.now() - heard > 2 * PATIENCE) end(new Error('ETIMEDOUT'));
      }, 1000);
      const onPart = ({ percent }: { percent: number }) => part(Math.min(1, percent / 100));
      const onStop = () => end(new Error('stopped'));
      stop.addEventListener('abort', onStop);
      kind.updater.on('download-progress', onPart);
      try {
        const settled = kind.settle?.();
        settled?.catch(() => {});
        await kind.updater.downloadUpdate(token);
        await settled;
      } catch (error) {
        throw why ?? error;
      } finally {
        clearInterval(watch);
        stop.removeEventListener('abort', onStop);
        kind.updater.off('download-progress', onPart);
      }
    },
    install: (again) => kind.install(again),
    restart: kind.restart && (() => kind.restart?.()),
  };
}

const late = (ms: number) =>
  new Promise<never>((_resolve, reject) => {
    setTimeout(() => reject(new AppError('late', 'timed out')), ms).unref?.();
  });

const halves = async (folder: string) =>
  (await fs.readdir(folder).catch(() => []))
    .filter((name) => /^(\d+-)?temp-/.test(name))
    .map((name) => path.join(folder, name));
/** Half a download from a time the app was ended in the middle. They're a hundred megabytes each. */
async function sweep(folder: string) {
  for (const file of await halves(folder)) await fs.rm(file, { force: true }).catch(() => {});
}
async function halfIn(folder: string): Promise<number> {
  let bytes = 0;
  for (const file of await halves(folder)) {
    bytes += await fs.stat(file).then(
      (stat) => stat.size,
      () => 0,
    );
  }
  return bytes;
}
const pendingFolder = (updater: AppUpdater) => async () => {
  const inside = updater as unknown as {
    getOrCreateDownloadHelper(): Promise<{ cacheDirForPendingUpdate: string }>;
  };
  return (await inside.getOrCreateDownloadHelper().catch(() => null))?.cacheDirForPendingUpdate ?? null;
};

/** Windows. The installer runs without a window, waits until the app is gone, and keeps everything. */
export function windowsKind(updater: NsisUpdater): Kind {
  // `service.ts` decides, because a restart has to start the app again and an ordinary close doesn't.
  updater.autoInstallOnAppQuit = false;
  // Our installers have no block maps (`differentialPackage`), so it doesn't ask for them either.
  updater.disableDifferentialDownload = true;
  return {
    updater,
    downloads: pendingFolder(updater),
    install: (again) => void updater.install(true, again),
  };
}

export async function createUpdater(options: {
  /** Tests hand out versions from this computer. */
  feed: string | null;
  packaged: boolean;
  log: ((line: string) => void) | null;
  /** Where a build from source finds what the builder writes for a packaged one. */
  config?: string;
}): Promise<Updater> {
  const { NsisUpdater, MacUpdater } = await import('electron-updater');
  const { autoUpdater } = await import('electron');
  const set = <T extends AppUpdater>(updater: T): T => {
    prepare(updater, options.log);
    if (options.config) updater.updateConfigPath = options.config;
    if (!options.packaged) updater.forceDevUpdateConfig = true;
    if (options.feed) updater.setFeedURL({ provider: 'generic', url: options.feed });
    return updater;
  };
  if (process.platform === 'darwin') {
    return wrap(() => {
      const updater = set(new MacUpdater());
      return {
        updater,
        downloads: pendingFolder(updater),
        // macOS checks and unpacks it as soon as it's here, and swaps the app when it closes.
        settle: () =>
          new Promise((resolve, reject) => {
            autoUpdater.once('update-downloaded', () => resolve());
            autoUpdater.once('error', reject);
          }),
        install: () => {},
        restart: () => updater.quitAndInstall(),
      };
    });
  }
  return wrap(() => {
    const kind = windowsKind(set(new NsisUpdater()));
    // A build from source has nothing to put a new version in the place of.
    return options.packaged
      ? kind
      : { ...kind, install: (again) => options.log?.(`installer ${again ? 'again' : 'once'}`) };
  });
}
