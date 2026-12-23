/** Opening, closing and remembering projects. */
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { baseplates, filesOf, ignoreFor } from '../../core/baseplates';
import type { Emitter } from '../../core/emitter';
import { type Folder, toBytes } from '../../core/platform';
import { OpenProject } from '../../core/project';
import {
  AppError,
  type NewProject,
  type NewProjectCheck,
  type OpenOptions,
  type PickFor,
  PRODUCT,
  type Project,
  type ProjectsApi,
  type RecentProject,
  type Settings,
  system,
} from '../../shared';
import { GraphProcess } from '../analysis';
import { JsonFile } from '../json-file';
import { DiskFolder } from '../platform/disk';
import { watchFolder } from '../platform/watch';
import {
  cleanRoot,
  driveOf,
  folderNameProblem,
  isNetwork,
  isTooLong,
  nameOf,
  rootKey,
  tooBroad,
} from './project-paths';
import { electronSystem, type ProjectSystem } from './project-system';

const entrySchema = z.object({
  id: z.string().regex(/^[\w-]+$/),
  name: z.string(),
  root: z.string().min(1),
  lastOpenedAt: z.string(),
  fileCount: z.number().catch(0),
  isSample: z.boolean().catch(false),
  pinned: z.boolean().catch(false),
});
type Entry = z.infer<typeof entrySchema>;

/** One damaged line loses that line, not the whole list. */
const entries = z.array(z.unknown()).transform((items) =>
  items.flatMap((item) => {
    const entry = entrySchema.safeParse(item);
    return entry.success ? [entry.data] : [];
  }),
);
const savedSchema = z.preprocess(
  // The first version of this file was only the list.
  (raw) => (Array.isArray(raw) ? { recent: raw } : (raw ?? {})),
  z.object({
    recent: entries.default([]),
    /** Projects that moved keep their id, and so their timeline: key of the new place to id. */
    moved: z.record(z.string(), z.string()).catch({}).default({}),
    /** Where the last new project was made. */
    newIn: z.string().optional().catch(undefined),
  }),
);
type Saved = z.infer<typeof savedSchema>;

interface Open {
  info: Project;
  project: OpenProject;
  stopWatching: () => Promise<void>;
  counting: NodeJS.Timeout | null;
}

const REMEMBER = 40;
/** A network drive that's asleep can take half a minute to answer. Lists don't wait for that. */
const PATIENCE = 700;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.());
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException)?.code ?? '';
const isFolder = (at: string) =>
  fs.stat(at).then(
    (stat) => stat.isDirectory(),
    () => false,
  );

export class ProjectsService implements ProjectsApi {
  private open_: Open | null = null;
  private file: JsonFile<Saved>;
  private saved: Saved = { recent: [], moved: {} };
  private queue: Promise<unknown> = Promise.resolve();
  private reopening: Promise<void> | null = null;
  private backTo: string | null = null;

  constructor(
    data: Folder,
    private dataRoot: string,
    private emitter: Emitter,
    private settings: () => Settings,
    private system: ProjectSystem = electronSystem(),
    private timing = { countAfter: 1200, watchFor: 250, reopenFor: 900 },
  ) {
    this.file = new JsonFile(data, 'projects.json', (raw) => savedSchema.parse(raw));
  }
  async load() {
    this.saved = await this.file.read();
  }
  active(): OpenProject | null {
    return this.open_?.project ?? null;
  }
  need(): OpenProject {
    if (!this.open_) throw new AppError('no-project', 'Open a project first.');
    return this.open_.project;
  }

  /** Opening, closing and moving happen one after the other, however fast someone clicks. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work, work);
    this.queue = result.catch(() => {});
    return result;
  }
  private key = (root: string) => rootKey(root, this.system.platform);

  // What's there

  /** The first question the window asks. With "reopen last project" on, that starts here. */
  async current() {
    this.reopening ??= this.reopenLast().catch((error) =>
      console.error('[projects] the last project stayed closed:', codeOf(error) || String(error)),
    );
    // A big project keeps opening in the background, and `projects:opened` tells the window.
    await Promise.race([this.reopening, wait(this.timing.reopenFor)]);
    return this.open_?.info ?? null;
  }
  /** After a restart for a new version, people are back where they were, whatever the setting says. */
  comeBackTo(root: string | null) {
    this.backTo = root;
  }
  private async reopenLast() {
    const { setupDone, home } = this.settings();
    if (!setupDone || this.open_) return;
    const last = this.saved.recent.toSorted((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))[0];
    const root = this.backTo ?? (home.reopenLastProject ? last?.root : null);
    if (root) await this.open(root);
  }

  async recent(): Promise<RecentProject[]> {
    const list = await Promise.all(this.saved.recent.map((entry) => this.lookAt(entry)));
    return list.sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.lastOpenedAt.localeCompare(a.lastOpenedAt),
    );
  }
  private async lookAt(entry: Entry): Promise<RecentProject> {
    // No answer in time means "we don't know", and nobody should read "it's gone" then.
    const exists = await Promise.race([isFolder(entry.root), wait(PATIENCE).then(() => true)]);
    if (exists) return { ...entry, exists };
    const drive = path.parse(entry.root).root;
    const driveThere = await Promise.race([isFolder(drive), wait(PATIENCE).then(() => false)]);
    return { ...entry, exists, missing: driveThere ? 'folder' : 'drive' };
  }

  async pickFolder(pickFor: PickFor = 'open') {
    const words = {
      open: { title: 'Open a project', button: 'Open' },
      new: { title: 'Where should the new project go?', button: 'Put it here' },
      find: { title: 'Where did the folder go?', button: "It's this one" },
    }[pickFor];
    const startIn = pickFor === 'new' ? await this.newProjectPlace() : undefined;
    return this.system.pick({ ...words, startIn });
  }
  async newProjectPlace() {
    const { newIn } = this.saved;
    const known = newIn ? await Promise.race([isFolder(newIn), wait(PATIENCE).then(() => false)]) : false;
    return known && newIn ? newIn : this.system.documents();
  }

  // Opening

  open(root: string, options?: OpenOptions) {
    return this.inTurn(() => this.openNow(root, options));
  }
  private async openNow(input: string, { force = false }: OpenOptions = {}): Promise<Project> {
    const root = await this.asWritten(cleanRoot(input, this.system.platform));
    const key = this.key(root);
    if (this.open_ && this.key(this.open_.info.root) === key) return this.open_.info;
    // Everything that can go wrong is checked before the project that's open now is closed.
    await this.checkFolder(root);
    const known = this.saved.recent.find((entry) => this.key(entry.root) === key);
    if (!force && !known) {
      const problem = tooBroad(root, this.system.places(), this.system.platform);
      if (problem) {
        throw new AppError(
          'too-broad',
          problem,
          'A project works best in a folder of its own. In one this big, everything takes longer and agents can reach files you may not mean to share.',
        );
      }
    }
    await this.closeNow();
    return this.start(root, known?.id ?? this.idFor(key), known?.isSample ?? false);
  }

  /** The folder's name the way it's written on disk, when only letter case is different. */
  private async asWritten(root: string): Promise<string> {
    if (this.system.platform !== 'win32') return root;
    const real = await Promise.race([fs.realpath(root).catch(() => root), wait(PATIENCE).then(() => root)]);
    return this.key(real) === this.key(root) ? real : root;
  }
  private async checkFolder(root: string) {
    const { platform } = this.system;
    if (isTooLong(root, platform)) {
      throw new AppError(
        'path-too-long',
        "That folder's address is too long for the terminal and for agents to work in.",
        'Move it closer to the top of the drive, for example into C:\\code.',
      );
    }
    const drive = driveOf(root, platform);
    try {
      const stat = await fs.stat(root);
      if (!stat.isDirectory()) {
        throw new AppError('no-folder', `${nameOf(root, platform)} is a file.`, 'Open the folder it is in.');
      }
      // Listing it is the real test. Windows can show a folder and still refuse to open it.
      const folder = await fs.opendir(root);
      await folder.read().finally(() => folder.close());
    } catch (error) {
      if (error instanceof AppError) throw error;
      const code = codeOf(error);
      if (['EACCES', 'EPERM'].includes(code)) {
        throw new AppError(
          'no-access',
          `You don't have permission to look inside ${nameOf(root, platform)}.`,
          'Change its permissions, or ask whoever looks after this computer.',
        );
      }
      if (code === 'ENAMETOOLONG') {
        throw new AppError('path-too-long', "That folder's address is too long.", 'Move it higher up.');
      }
      const gone = code === 'ENOENT' || code === 'ENOTDIR';
      if (isNetwork(root, platform) && !(await isFolder(path.parse(root).root))) {
        throw new AppError(
          'offline',
          `${drive} isn't answering.`,
          'Check that you are on the same network, then try again.',
        );
      }
      if (gone && platform === 'win32' && !(await isFolder(path.parse(root).root))) {
        throw new AppError('offline', `The ${drive} drive isn't connected.`, 'Plug it in, then try again.');
      }
      if (gone) {
        throw new AppError(
          'no-folder',
          `${nameOf(root, platform)} isn't there anymore.`,
          'It may have been moved or renamed. Pick it again from its new place.',
        );
      }
      throw new AppError(
        'no-access',
        `${nameOf(root, platform)} can't be opened.`,
        code ? `The system said ${code}.` : undefined,
      );
    }
  }
  /** The same folder always gets the same id. A project that moved keeps the one it had. */
  private idFor(key: string): string {
    const moved = this.saved.moved[key];
    if (moved) return moved;
    const taken = new Set([
      ...this.saved.recent.map((entry) => entry.id),
      ...Object.values(this.saved.moved),
    ]);
    for (let n = 0; ; n++) {
      const id = createHash('sha256')
        .update(n === 0 ? key : `${key}\n${n}`)
        .digest('hex')
        .slice(0, 16);
      if (!taken.has(id)) return id;
    }
  }

  private async start(root: string, id: string, isSample: boolean): Promise<Project> {
    const project = new OpenProject(
      {
        id,
        root,
        isSample,
        folder: new DiskFolder(root),
        data: new DiskFolder(await this.dataFolder(id)),
        hide: () => this.settings().files.hide,
        history: () => this.settings().history,
        trash: async (paths) => {
          for (const p of paths) await this.system.trash(path.join(root, ...p.split('/')));
        },
        readGraph: (listFiles, emitter) => new GraphProcess(root, listFiles, emitter),
        keepNotesIn: () => this.settings().notes.keepIn,
      },
      this.emitter,
    );
    const watching = this.watch(project, root);
    let caughtUp: Promise<void>;
    try {
      ({ caughtUp } = await project.begin());
      // Most projects are done in this time. A big one shows while it's still being read.
      await Promise.race([Promise.all([caughtUp, watching]), wait(this.timing.watchFor)]);
    } catch (error) {
      void watching.then((stop) => stop());
      await project.stop().catch(() => {});
      throw error;
    }

    const now = new Date().toISOString();
    const old = this.saved.recent.find((entry) => entry.id === id);
    const info: Project = {
      id,
      name: nameOf(root, this.system.platform),
      root,
      openedAt: now,
      // Last time's number. The real one follows once the project is on screen.
      fileCount: old?.fileCount ?? 0,
      isSample,
    };
    const open: Open = {
      info,
      project,
      stopWatching: async () => (await watching)(),
      counting: null,
    };
    this.open_ = open;
    const { name, fileCount } = info;
    await this.remember([
      { id, name, root, lastOpenedAt: now, fileCount, isSample, pinned: old?.pinned ?? false },
      ...this.saved.recent.filter((entry) => entry.id !== id),
    ]);
    this.emitter.emit('projects:opened', info);
    caughtUp.catch((error) => this.giveUp(open, error));
    open.counting = setTimeout(() => void this.count(open), this.timing.countAfter);
    return info;
  }
  /** The timeline couldn't read the project after all. Going on without a way back isn't safe. */
  private giveUp(open: Open, error: unknown) {
    if (this.open_ !== open) return;
    console.error('[projects] closed, because its timeline could not be read:', error);
    const { code, message, hint } =
      error instanceof AppError
        ? error
        : new AppError('no-timeline', `${PRODUCT.name} couldn't read all of ${open.info.name}.`);
    void this.close().then(() => this.emitter.emit('projects:trouble', { code, message, hint }));
  }
  private async watch(project: OpenProject, root: string): Promise<() => Promise<void>> {
    try {
      return await watchFolder(
        root,
        () => this.settings().files.hide,
        (changes) => project.noticed(changes),
      );
    } catch (error) {
      console.error('[projects] this folder is not being watched:', codeOf(error) || String(error));
      return async () => {};
    }
  }
  /** Decides how big the building is. Never worth waiting for. */
  private async count(open: Open) {
    try {
      const { length } = await open.project.files.all();
      if (this.open_ !== open || open.info.fileCount === length) return;
      open.info.fileCount = length;
      await this.remember(
        this.saved.recent.map((entry) =>
          entry.id === open.info.id ? { ...entry, fileCount: length } : entry,
        ),
      );
    } catch (error) {
      console.error('[projects] files not counted:', codeOf(error) || String(error));
    }
  }
  private async dataFolder(id: string) {
    const folder = path.join(this.dataRoot, 'projects', id);
    await fs.mkdir(folder, { recursive: true });
    return folder;
  }

  // The list

  private async remember(recent: Entry[], rest: Partial<Omit<Saved, 'recent'>> = {}) {
    const byTime = recent.toSorted((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt));
    const kept = new Set(byTime.filter((entry) => !entry.pinned).slice(0, REMEMBER));
    this.saved = {
      ...this.saved,
      ...rest,
      recent: byTime.filter((entry) => entry.pinned || kept.has(entry)),
    };
    // A full disk is no reason to keep someone out of their project.
    await this.file.write(this.saved).catch((error) => console.error('[projects] list not saved:', error));
    void this.recent().then((list) => this.emitter.emit('projects:recent-changed', list));
  }
  private entry(id: string): Entry {
    const entry = this.saved.recent.find((p) => p.id === id);
    if (!entry) throw new AppError('not-listed', "That project isn't on the list anymore.");
    return entry;
  }
  async forget(id: string) {
    await this.remember(this.saved.recent.filter((entry) => entry.id !== id));
  }
  async pin(id: string, pinned: boolean) {
    this.entry(id);
    await this.remember(this.saved.recent.map((entry) => (entry.id === id ? { ...entry, pinned } : entry)));
  }
  async show(id: string) {
    const { root, name } = this.entry(id);
    if (!(await isFolder(root))) {
      throw new AppError('no-folder', `${name} isn't there anymore.`, 'It may have been moved or renamed.');
    }
    this.system.showInExplorer(root);
  }
  relink(id: string, input: string) {
    return this.inTurn(async () => {
      const entry = this.entry(id);
      const root = await this.asWritten(cleanRoot(input, this.system.platform));
      const key = this.key(root);
      const other = this.saved.recent.find((p) => p.id !== id && this.key(p.root) === key);
      if (other) {
        throw new AppError(
          'already-listed',
          `That folder is already on your list as ${other.name}.`,
          `Open ${other.name}, and take the old ${entry.name} off the list.`,
        );
      }
      await this.checkFolder(root);
      const broad = tooBroad(root, this.system.places(), this.system.platform);
      if (broad) throw new AppError('too-broad', broad, `Pick the folder of ${entry.name} itself.`);
      await this.closeNow();
      const name = nameOf(root, this.system.platform);
      await this.remember(
        this.saved.recent.map((p) => (p.id === id ? { ...p, root, name } : p)),
        { moved: { ...this.saved.moved, [key]: id } },
      );
      return this.start(root, id, entry.isSample);
    });
  }

  // New ones

  async baseplates() {
    return baseplates();
  }
  /** Where it would be, once its name and place have nothing wrong with them. */
  private newRoot(parent: string, name: string) {
    const clean = name.trim();
    const problem = folderNameProblem(clean);
    if (problem) throw new AppError('bad-name', problem.message, problem.hint);
    const place = cleanRoot(parent, this.system.platform);
    const root = path.join(place, clean);
    if (isTooLong(root, this.system.platform)) {
      throw new AppError('path-too-long', "That folder's address gets too long.", 'Pick a higher folder.');
    }
    return { clean, place, root };
  }
  private nameTaken = (name: string) =>
    new AppError(
      'name-taken',
      `There's already a folder called ${name} there.`,
      'Use another name, or open that folder instead.',
    );
  async checkNew({ parent, name }: { parent: string; name: string }): Promise<NewProjectCheck> {
    try {
      const { clean, root } = this.newRoot(parent, name);
      // A place that doesn't answer isn't a problem with the name. Making it says what's wrong.
      const taken = await Promise.race([
        fs.lstat(root).then(
          () => true,
          () => false,
        ),
        wait(PATIENCE).then(() => false),
      ]);
      if (taken) throw this.nameTaken(clean);
      return { problem: null, id: await this.idFromBefore(this.key(root)) };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return { problem: { message: error.message, hint: error.hint }, id: null };
    }
  }
  /**
   * There was a project in this very place, and its folder is gone. What was in it can still be had back
   * from its timeline, so whatever is made there now goes on with the same id.
   */
  private async idFromBefore(key: string): Promise<string | null> {
    const listed = this.saved.recent.find((entry) => this.key(entry.root) === key);
    if (listed) return listed.id;
    const id = this.idFor(key);
    return (await isFolder(path.join(this.dataRoot, 'projects', id))) ? id : null;
  }
  private async mayHaveId(id: string): Promise<boolean> {
    if (!/^[\w-]{8,64}$/.test(id)) return false;
    const taken =
      this.saved.recent.some((entry) => entry.id === id) || Object.values(this.saved.moved).includes(id);
    return !taken && !(await isFolder(path.join(this.dataRoot, 'projects', id)));
  }

  create({ parent, name, id, start }: NewProject) {
    return this.inTurn(async () => {
      const { clean, place, root } = this.newRoot(parent, name);
      const files = start && (start.files === 'all' ? filesOf : ignoreFor)(start.baseplate, clean);
      if (start && !files) throw new AppError('no-baseplate', "There's no baseplate like that.");
      const key = this.key(root);
      const before = await this.idFromBefore(key);
      await fs.mkdir(root).catch((error) => {
        const code = codeOf(error);
        if (code === 'EEXIST') throw this.nameTaken(clean);
        if (code === 'ENOENT') {
          throw new AppError('no-folder', "The place for it isn't there anymore.", 'Pick another place.');
        }
        if (['EACCES', 'EPERM', 'EROFS'].includes(code)) {
          throw new AppError('no-access', "You can't make folders there.", 'Pick another place.');
        }
        if (code === 'ENOSPC') {
          throw new AppError('disk-full', 'That drive is full.', 'Make some room, or pick another drive.');
        }
        throw error;
      });
      const written: string[] = [];
      try {
        const folder = new DiskFolder(root);
        for (const [file, text] of Object.entries(files ?? {})) {
          written.push(file);
          await folder.write(file, toBytes(text));
        }
        this.saved = { ...this.saved, newIn: place };
        // The folder has to lead to this id again, also after it was taken off the list.
        if (!before && id && (await this.mayHaveId(id))) {
          this.saved = { ...this.saved, moved: { ...this.saved.moved, [key]: id } };
        }
        return await this.openNow(root, { force: true });
      } catch (error) {
        await this.takeBack(root, written);
        throw error;
      }
    });
  }
  /**
   * Making it stopped halfway, so the name is free again for the next try. Takes away only what was
   * written a moment ago: a folder that has anything else in it stays.
   */
  private async takeBack(root: string, written: string[]) {
    const folders = new Set<string>();
    for (const file of written) {
      await fs.rm(path.join(root, ...file.split('/')), { force: true }).catch(() => {});
      for (let at = path.posix.dirname(file); at !== '.'; at = path.posix.dirname(at)) folders.add(at);
    }
    const deepest = [...folders].sort((a, b) => b.length - a.length);
    for (const at of [...deepest, '']) await fs.rmdir(path.join(root, ...at.split('/'))).catch(() => {});
    if (await isFolder(root)) return;
    const { [this.key(root)]: _gone, ...moved } = this.saved.moved;
    this.saved = { ...this.saved, moved };
  }

  openSample() {
    return this.inTurn(async () => {
      const known = this.saved.recent.find((entry) => entry.isSample);
      const root = known && (await isFolder(known.root)) ? known.root : await this.copySample();
      const key = this.key(root);
      if (this.open_ && this.key(this.open_.info.root) === key) return this.open_.info;
      await this.closeNow();
      const listed = this.saved.recent.find((entry) => this.key(entry.root) === key);
      return this.start(root, listed?.id ?? this.idFor(key), true);
    });
  }
  /** Makes a copy to play with, in Documents or, when Windows guards that, in the app's own folder. */
  private async copySample(): Promise<string> {
    const problems: unknown[] = [];
    for (const parent of [this.system.documents(), path.join(this.dataRoot, 'practice')]) {
      try {
        await fs.mkdir(parent, { recursive: true });
        for (let n = 1; n < 50; n++) {
          const root = path.join(parent, n === 1 ? 'Kettle' : `Kettle ${n}`);
          const taken = await fs.stat(root).catch(() => null);
          if (taken && !(await this.isSampleCopy(root))) continue;
          if (taken) return root;
          // Under another name until it's complete, so half a copy is never mistaken for a whole one.
          const half = path.join(parent, `.kettle-${randomBytes(4).toString('hex')}`);
          try {
            await fs.cp(this.system.sample(), half, { recursive: true });
            await fs.rename(path.join(half, 'gitignore.txt'), path.join(half, '.gitignore'));
            await fs.rename(half, root);
          } catch (error) {
            await fs.rm(half, { recursive: true, force: true }).catch(() => {});
            throw error;
          }
          return root;
        }
      } catch (error) {
        problems.push(error);
      }
    }
    console.error('[projects] practice project not copied', ...problems);
    throw new AppError(
      'no-sample',
      "The practice project couldn't be copied to your computer.",
      `Check that there is room on the drive and that ${system.name} lets ${PRODUCT.name} write in Documents.`,
    );
  }
  /** Someone may well have a Kettle folder of their own. */
  private async isSampleCopy(root: string): Promise<boolean> {
    const nameIn = async (folder: string) =>
      JSON.parse(await fs.readFile(path.join(folder, 'package.json'), 'utf8')).name as string;
    try {
      return (await nameIn(root)) === (await nameIn(this.system.sample()));
    } catch {
      return false;
    }
  }

  // Closing

  close() {
    return this.inTurn(() => this.closeNow());
  }
  private async closeNow() {
    const open = this.open_;
    if (!open) return;
    this.open_ = null;
    if (open.counting) clearTimeout(open.counting);
    // Closing always works, even when the folder was pulled out from under it.
    await open.project.stop().catch((error) => console.error('[projects] closing', error));
    void open.stopWatching().catch((error) => console.error('[projects] closing', error));
    this.emitter.emit('projects:closed', { id: open.info.id });
  }
}
