/** Looks for new versions of the app and puts them in place. */
import { appendFileSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { z } from 'zod';
import type { Emitter } from '../../core/emitter';
import type { Folder } from '../../core/platform';
import { AppError, PRODUCT, type Settings, type UpdateState, type UpdatesApi } from '../../shared';
import { JsonFile } from '../json-file';
import { createUpdater, type NewVersion, type Updater } from './updater';
import { testFeed, thisPlace, type Way, wayToUpdate } from './way';
import { explain } from './words';

export interface UpdatesParts {
  emitter: Emitter;
  settings: () => Settings;
  data: Folder;
  /** Closes the app like the person would, asking about unsaved work. False when they stayed. */
  close: () => Promise<boolean>;
  /** Ends the project and everything that runs in it. The app itself is still there afterwards. */
  leave: () => Promise<void>;
  /** The folder of the open project, to come back to. */
  root: () => string | null;
}
/** What's different in a test. */
export interface UpdatesDesktop {
  version: string;
  way(): Promise<Way>;
  updater(): Promise<Updater>;
  quit(): void;
  /** Called when nothing of the app is left but its last breath. Not when it was ended by force. */
  onQuit(run: () => void): void;
  now(): number;
}

const MINUTE = 60_000;
export const TIMES = {
  /** The person comes first. By now the project is open and the disk is quiet. */
  first: 15_000,
  /** How often it checks if it's time. A computer that slept doesn't count its timers. */
  beat: 5 * MINUTE,
  between: 4 * 60 * MINUTE,
  /** After it didn't work, for example without internet. */
  again: 30 * MINUTE,
  /** Coming back to the project belongs to a restart, not to the next morning. */
  comeBack: 10 * MINUTE,
};

const savedSchema = z.preprocess(
  (raw) => raw ?? {},
  z.object({
    /** The version that ran last. */
    ran: z.string().nullable().catch(null).default(null),
    /** The last time this was the newest one, for the first seconds of the next start. */
    newestAt: z.string().nullable().catch(null).default(null),
    /** What a new version said about itself, kept until it runs. */
    notes: z.object({ version: z.string(), text: z.string() }).nullable().catch(null).default(null),
    comeBack: z.object({ root: z.string(), at: z.number() }).nullable().catch(null).default(null),
  }),
);
type Saved = z.infer<typeof savedSchema>;

export interface UpdatesService extends UpdatesApi {
  begin(): void;
  /** The project to open again, right after a restart for a new version. Null at any other start. */
  comeBack(): Promise<string | null>;
}

export function createUpdatesService(
  parts: UpdatesParts,
  desktop: UpdatesDesktop = realDesktop(),
): UpdatesService {
  const { emitter, settings } = parts;
  const mode = () => settings().updates.mode;
  const file = new JsonFile<Saved>(parts.data, 'updates.json', (raw) => savedSchema.parse(raw));
  let saved: Saved = savedSchema.parse(null);
  let news: Awaited<ReturnType<UpdatesApi['whatsNew']>> = null;
  let backTo: string | null = null;
  let way: Way = 'not-here';
  let state: UpdateState = { kind: 'not-here' };
  let updater: Promise<Updater> | null = null;
  /** The one that holds a finished download. At the very end there's no time left to wait for it. */
  let holder: Updater | null = null;
  let found: NewVersion | null = null;
  /** When it's time to look by itself again. */
  let nextLook = Number.POSITIVE_INFINITY;
  let looking: Promise<void> | null = null;
  let getting: AbortController | null = null;
  let restarting = false;

  const show = (next: UpdateState) => {
    state = way === 'by-hand' ? { ...next, byHand: true } : next;
    emitter.emit('updates:changed', state);
  };
  const keep = (change: Partial<Saved>) => {
    saved = { ...saved, ...change };
    return file.write(saved).catch((error) => console.error('[updates] not remembered:', error));
  };
  const failed = (error: unknown) => {
    const { why, quiet } = explain(error);
    if (!quiet) console.error('[updates]', error instanceof Error ? error.message : error);
    nextLook = desktop.now() + (quiet ? TIMES.again : TIMES.between);
    show({ kind: 'failed', why, quiet, at: new Date(desktop.now()).toISOString() });
  };
  const tools = () => {
    updater ??= desktop.updater();
    // One that didn't load gets another chance next time.
    updater.catch(() => {
      updater = null;
    });
    return updater;
  };

  const lookNow = async () => {
    show({ kind: 'looking' });
    try {
      found = await (await tools()).look();
    } catch (error) {
      if (state.kind === 'looking') failed(error);
      return;
    }
    // Switched off while it was asking.
    if (state.kind !== 'looking') return;
    nextLook = desktop.now() + TIMES.between;
    if (!found) {
      const at = new Date(desktop.now()).toISOString();
      void keep({ newestAt: at });
      return show({ kind: 'newest', at });
    }
    const { version, notes, size } = found;
    void keep({ newestAt: null, notes: notes ? { version, text: notes } : null });
    show({
      kind: way === 'itself' ? 'found' : 'by-hand',
      version,
      notes,
      size,
      page: `${PRODUCT.repository}/releases/tag/v${version}`,
    });
  };
  /** Never while something is on its way or waiting to go in: that comes first. */
  const look = (): Promise<void> => {
    if (way === 'not-here' || getting || state.kind === 'ready') return Promise.resolve();
    looking ??= lookNow().finally(() => {
      looking = null;
    });
    return looking;
  };

  const get = async () => {
    if (!found || getting || state.kind !== 'found') return;
    const { version, notes } = found;
    const stop = new AbortController();
    getting = stop;
    let shown = 0;
    show({ kind: 'getting', version, notes, part: 0 });
    try {
      const tool = await tools();
      await tool.get((part) => {
        if (getting !== stop || part - shown < 0.01) return;
        shown = part;
        show({ kind: 'getting', version, notes, part });
      }, stop.signal);
      if (getting !== stop) return;
      holder = tool;
      show({ kind: 'ready', version, notes });
    } catch (error) {
      if (getting === stop) failed(error);
    } finally {
      if (getting === stop) getting = null;
    }
  };
  const lookByItself = async () => {
    await look();
    if (mode() === 'auto' && state.kind === 'found') await get();
  };
  const beat = () => {
    if (mode() !== 'off' && desktop.now() >= nextLook) void lookByItself();
  };

  let was = mode();
  const follow = () => {
    const now = mode();
    if (now === was || way === 'not-here') return;
    was = now;
    if (now === 'off') {
      const going = getting;
      getting = null;
      going?.abort();
      found = null;
      show({ kind: 'off' });
    } else if (state.kind === 'off') {
      void lookByItself();
    } else if (now === 'auto') {
      void get();
    }
  };

  /** What the last run left behind. */
  const started = (async () => {
    saved = await file.read();
    const { ran, notes, comeBack } = saved;
    const { version } = desktop;
    if (ran && ran !== version && notes?.version === version)
      news = { version, from: ran, notes: notes.text };
    const age = comeBack ? desktop.now() - comeBack.at : Number.POSITIVE_INFINITY;
    if (comeBack && age >= 0 && age < TIMES.comeBack) backTo = comeBack.root;
    if (ran !== version || comeBack)
      await keep({ ran: version, comeBack: null, ...(news ? { notes: null } : {}) });
  })().catch((error) => console.error('[updates] nothing remembered:', error));

  return {
    begin() {
      void (async () => {
        await started;
        way = await desktop.way();
        if (way === 'not-here') return;
        was = mode();
        if (was === 'off') show({ kind: 'off' });
        else show(saved.newestAt ? { kind: 'newest', at: saved.newestAt } : { kind: 'looking' });
        emitter.on('settings:changed', follow);
        desktop.onQuit(() => {
          if (state.kind === 'ready') holder?.install(restarting);
        });
        nextLook = desktop.now() + TIMES.first;
        setTimeout(beat, TIMES.first).unref?.();
        setInterval(beat, TIMES.beat).unref?.();
      })().catch((error) => console.error('[updates] not looking:', error));
    },
    async comeBack() {
      await started;
      return backTo;
    },

    state: async () => state,
    async look() {
      await look();
      // With "by itself" the person doesn't have to ask twice. The answer doesn't wait for the download.
      if (mode() === 'auto') void get();
      return state;
    },
    get,
    async restart() {
      if (state.kind !== 'ready')
        throw new AppError('not-ready', 'The new version is not here yet.', 'Look again in Settings, About.');
      const root = parts.root();
      if (!(await parts.close())) return;
      restarting = true;
      if (root) await keep({ comeBack: { root, at: desktop.now() } });
      await parts.leave();
      if (holder?.restart) holder.restart();
      else desktop.quit();
    },
    async whatsNew() {
      await started;
      return news;
    },
  };
}

function realDesktop(): UpdatesDesktop {
  const feed = testFeed(process.env.BLUEPRINT_UPDATES_FROM);
  const { isPackaged: packaged } = app;
  const own = (name: string) => path.join(app.getPath('userData'), name);
  return {
    version: app.getVersion(),
    // With a feed on this computer, a build from source goes all the way up to the installer.
    way: async () => (feed && !packaged ? 'itself' : wayToUpdate(thisPlace(packaged))),
    updater: async () => {
      const config = packaged ? undefined : own('app-update.yml');
      if (config) await fs.writeFile(config, `updaterCacheDirName: ${PRODUCT.slug}-updater\n`);
      const log = (line: string) => appendFileSync(own('updates.log'), `${line}\n`);
      return createUpdater({ feed, packaged, config, log: feed ? log : null });
    },
    quit: () => app.quit(),
    onQuit: (run) => app.once('quit', (_event, code) => code === 0 && run()),
    now: () => Date.now(),
  };
}
