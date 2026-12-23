/**
 * The whole app without a desktop: real core services over files in memory.
 * Used by the browser preview, by UI tests and while building screens.
 */

import { practiceDriver } from '../core/agents/drivers/practice';
import { AgentsService } from '../core/agents/service';
import { readHere } from '../core/analysis/service';
import { baseplates, filesOf, ignoreFor } from '../core/baseplates';
import { Emitter } from '../core/emitter';
import { MemoryFolder } from '../core/platform/memory';
import { OpenProject } from '../core/project';
import {
  type ApiClient,
  AppError,
  type ConnectedAgent,
  type Detected,
  defaultSettings,
  isMac,
  type Project,
  type RecentProject,
  type Settings,
  type SettingsPatch,
  settingsSchema,
  type UpdateState,
  type UpdatesApi,
} from '../shared';
import { pretendDebug } from './pretend-debug';
import { type GitStory, pretendGit } from './pretend-git';
import { pretendUpdates } from './pretend-updates';

/** Where the made-up person's things are on a Mac. */
const HOME = '/Users/you';
const raw = import.meta.glob('../../resources/sample/kettle/**/*', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export function sampleFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [path, text] of Object.entries(raw)) {
    const name = path.replace('../../resources/sample/kettle/', '');
    files[name === 'gitignore.txt' ? '.gitignore' : name] = text;
  }
  return files;
}

export function merge<T>(base: T, patch: unknown): T {
  if (typeof base !== 'object' || base === null || Array.isArray(base)) return patch as T;
  const next = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === undefined) continue;
    const old = next[key];
    next[key] = old && typeof old === 'object' && value !== null ? merge(old, value) : value;
  }
  return next as T;
}

const noTerminal = async (): Promise<never> => {
  throw new AppError('preview', 'The terminal works in the installed app, not in this preview.');
};

export interface MemoryApiOptions {
  /** As if the film of the very first start plays over this page, until this is settled. */
  firstOpening?: Promise<void>;
  settings?: SettingsPatch;
  agents?: ConnectedAgent[];
  /** Programs to pretend are on this computer. */
  detected?: Detected[];
  recent?: RecentProject[];
  suggestedName?: string | null;
  /** What the update notice should show. */
  update?: UpdateState;
  /** Where the made-up story of the project's git starts. */
  git?: GitStory;
  /** As if it opens for the first time after an update. */
  news?: Awaited<ReturnType<UpdatesApi['whatsNew']>>;
}

export function createMemoryApi(options: MemoryApiOptions = {}): ApiClient {
  const emitter = new Emitter();
  let settings: Settings = settingsSchema.parse(merge(defaultSettings(), options.settings ?? {}));
  let agents = options.agents ?? [];
  let recent: RecentProject[] = options.recent ?? [];
  let open: { info: Project; project: OpenProject } | null = null;
  const disk = new MemoryFolder('Kettle', sampleFiles());
  const sampleData = new MemoryFolder('data');

  const service = new AgentsService(
    {
      drivers: [practiceDriver],
      detect: async (kind) => (options.detected ?? []).filter((d) => !kind || d.kind === kind),
      load: async () => agents,
      save: async (next) => {
        agents = next;
      },
      setKey: async () => {},
      key: async () => null,
      makeProfile: async () => undefined,
      signIn: async () => {
        throw new AppError('preview', "The preview can't open programs on your computer.");
      },
      install: async () => {
        throw new AppError('preview', "The preview can't install anything on your computer.");
      },
      pickProgram: async () => null,
      forgetProgram: async (kind) =>
        (options.detected ?? []).find((d) => d.kind === kind) ?? { kind, found: false, signedIn: 'unknown' },
    },
    emitter,
    () => settings,
    () => open?.project ?? null,
  );
  const need = () => {
    if (!open) throw new AppError('no-project', 'Open a project first.');
    return open.project;
  };
  /** Made while this page is open. They're gone when it's closed. */
  const made = new Map<string, { info: Project; disk: MemoryFolder; data: MemoryFolder }>();
  const place = isMac ? `${HOME}/Documents` : 'C:\\Users\\you\\Documents';
  const close = async () => {
    const id = open?.info.id;
    await open?.project.stop();
    open = null;
    if (id) emitter.emit('projects:closed', { id });
  };
  const openHere = async (
    { id, name, root, isSample }: Pick<Project, 'id' | 'name' | 'root' | 'isSample'>,
    disk: MemoryFolder,
    data: MemoryFolder,
  ): Promise<Project> => {
    await close();
    const project = new OpenProject(
      {
        id,
        root: null,
        isSample,
        folder: disk,
        data,
        readGraph: readHere(disk),
        hide: () => settings.files.hide,
        history: () => settings.history,
        trash: async (paths) => {
          for (const path of paths) await disk.remove(path);
        },
        keepNotesIn: () => settings.notes.keepIn,
      },
      emitter,
    );
    await project.start();
    const now = new Date().toISOString();
    const info: Project = { id, name, root, openedAt: now, fileCount: disk.paths().length, isSample };
    open = { info, project };
    recent = [
      { ...info, lastOpenedAt: now, exists: true, pinned: false },
      ...recent.filter((r) => r.id !== id),
    ];
    emitter.emit('projects:recent-changed', recent);
    emitter.emit('projects:opened', info);
    return info;
  };
  const inPlace = (parent: string, name: string) => `${parent}${isMac ? '/' : '\\'}${name.trim()}`;
  const openSample = async (): Promise<Project> => {
    if (open?.info.isSample) return open.info;
    const info = { id: 'sample', name: 'Kettle', root: inPlace(place, 'Kettle'), isSample: true };
    return openHere(info, disk, sampleData);
  };
  const checkNew = async ({ parent, name }: { parent: string; name: string }) => {
    const root = inPlace(parent, name).toLowerCase();
    const taken = recent.some((r) => r.exists && r.root.toLowerCase() === root);
    const clean = name.trim();
    const problem = taken
      ? {
          message: `There's already a folder called ${clean} there.`,
          hint: 'Use another name, or open that folder instead.',
        }
      : /[<>:"/\\|?*]/.test(clean)
        ? {
            message: 'That name has a sign in it that a folder on Windows cannot have.',
            hint: 'Letters, numbers, spaces and dashes are safe.',
          }
        : null;
    return { problem, id: null };
  };
  /** Calls whatever project is open at that moment. */
  const lazy = <T extends object>(pick: (project: OpenProject) => T): T =>
    new Proxy({} as T, {
      get:
        (_, method) =>
        async (...args: unknown[]) => {
          const target = pick(need()) as Record<PropertyKey, (...a: unknown[]) => unknown>;
          return target[method]?.(...args);
        },
    });

  return {
    on: emitter.on,
    app: {
      info: async () => ({
        version: 'preview',
        platform: 'web',
        isPreview: true,
        suggestedName: options.suggestedName ?? null,
        firstOpening: options.firstOpening !== undefined,
        ...(isMac && { home: HOME }),
      }),
      windowState: async () => ({ maximized: false, fullscreen: false, focused: true }),
      setTitleBar: async () => {},
      toggleFullscreen: async () => {},
      zoom: async () => 1,
      openExternal: async (url) => {
        if (url.startsWith('https://')) window.open(url, '_blank', 'noopener');
      },
      revealInFolder: async () => {
        throw new AppError('preview', "The preview keeps files in memory, so there's no folder to show.");
      },
      quit: async () => {},
      confirmClose: async () => {},
      menuBar: async () => {},
      // The preview has one page and no screen of its own, so the page plays the film itself.
      playFirstOpening: async () => {},
      behindFirstOpening: async () => options.firstOpening,
    },
    settings: {
      get: async () => settings,
      update: async (patch) => {
        settings = settingsSchema.parse(merge(settings, patch));
        emitter.emit('settings:changed', settings);
        return settings;
      },
      reset: async (section) => {
        const fresh = defaultSettings();
        settings = section
          ? { ...settings, [section]: fresh[section] }
          : { ...fresh, setupDone: true, name: settings.name, walkthrough: settings.walkthrough };
        emitter.emit('settings:changed', settings);
        return settings;
      },
    },
    projects: {
      current: async () => open?.info ?? null,
      recent: async () => recent,
      pickFolder: async () => {
        throw new AppError('preview', "This preview can't see the folders on your computer.");
      },
      newProjectPlace: async () => place,
      checkNew,
      baseplates: async () => baseplates(),
      show: async () => {
        throw new AppError('preview', "The preview keeps files in memory, so there's no folder to show.");
      },
      relink: async () => openSample(),
      open: async (root) => {
        const known = made.get(root);
        return known ? openHere(known.info, known.disk, known.data) : openSample();
      },
      create: async ({ parent, name, id = `made-${made.size}`, start }) => {
        const { problem } = await checkNew({ parent, name });
        if (problem) throw new AppError('name-taken', problem.message, problem.hint);
        const files = start && (start.files === 'all' ? filesOf : ignoreFor)(start.baseplate, name.trim());
        const disk = new MemoryFolder(name.trim(), files ?? {});
        const data = new MemoryFolder('data');
        const root = inPlace(parent, name);
        const info = await openHere({ id, name: name.trim(), root, isSample: false }, disk, data);
        made.set(root, { info, disk, data });
        return info;
      },
      openSample,
      close,
      forget: async (id) => {
        recent = recent.filter((r) => r.id !== id);
        emitter.emit('projects:recent-changed', recent);
      },
      pin: async (id, pinned) => {
        recent = recent.map((r) => (r.id === id ? { ...r, pinned } : r));
        emitter.emit('projects:recent-changed', recent);
      },
    },
    files: lazy((p) => p.files),
    graph: lazy((p) => p.graph),
    history: lazy((p) => p.history),
    notes: lazy((p) => p.notes),
    agents: service,
    terminal: {
      shells: async () => [],
      list: async () => [],
      create: noTerminal,
      history: async () => '',
      replay: async () => ({ text: '', end: 0 }),
      write: async () => {},
      received: async () => {},
      resize: async () => {},
      rename: noTerminal,
      restart: noTerminal,
      close: async () => {},
    },
    git: pretendGit(emitter, () => open?.project ?? null, options.git),
    debug: pretendDebug(emitter, () => open?.project ?? null),
    updates: pretendUpdates(emitter, options.update, options.news),
  };
}
