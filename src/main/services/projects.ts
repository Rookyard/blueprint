/** Opening, closing and remembering projects. Owned by the `home` area. */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { app, dialog, shell } from 'electron';
import { z } from 'zod';
import type { Emitter } from '../../core/emitter';
import type { Folder } from '../../core/platform';
import { OpenProject } from '../../core/project';
import { AppError, type Project, type ProjectsApi, type RecentProject, type Settings } from '../../shared';
import { GraphProcess } from '../analysis';
import { JsonFile } from '../json-file';
import { DiskFolder } from '../platform/disk';
import { watchFolder } from '../platform/watch';

const recentSchema = z
  .array(
    z.object({
      id: z.string(),
      name: z.string(),
      root: z.string(),
      lastOpenedAt: z.string(),
      fileCount: z.number(),
      isSample: z.boolean(),
      pinned: z.boolean(),
    }),
  )
  .default([]);
type Saved = z.infer<typeof recentSchema>;

export class ProjectsService implements ProjectsApi {
  private open_: { info: Project; project: OpenProject; stopWatching: () => Promise<void> } | null = null;
  private file: JsonFile<Saved>;
  private saved: Saved = [];

  constructor(
    data: Folder,
    private dataRoot: string,
    private emitter: Emitter,
    private settings: () => Settings,
  ) {
    this.file = new JsonFile(data, 'projects.json', (raw) => recentSchema.parse(raw));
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

  async current() {
    return this.open_?.info ?? null;
  }
  async recent(): Promise<RecentProject[]> {
    const list = await Promise.all(
      this.saved.map(async (p) => ({
        ...p,
        exists: await fs.stat(p.root).then(
          (s) => s.isDirectory(),
          () => false,
        ),
      })),
    );
    return list.sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.lastOpenedAt.localeCompare(a.lastOpenedAt),
    );
  }
  async pickFolder() {
    const result = await dialog.showOpenDialog({
      title: 'Open a project',
      buttonLabel: 'Open',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  }
  async open(input: string) {
    const root = path.resolve(input);
    const stat = await fs.stat(root).catch(() => null);
    if (!stat?.isDirectory()) {
      throw new AppError(
        'no-folder',
        "That folder isn't there anymore.",
        'Pick it again from its new place.',
      );
    }
    if (this.open_?.info.root === root) return this.open_.info;
    await this.close();
    const id = createHash('sha256')
      .update(process.platform === 'win32' ? root.toLowerCase() : root)
      .digest('hex')
      .slice(0, 16);
    const isSample = this.saved.find((p) => p.id === id)?.isSample ?? false;
    return this.start(root, id, isSample);
  }
  private async start(root: string, id: string, isSample: boolean) {
    const folder = new DiskFolder(root);
    const project = new OpenProject(
      {
        id,
        root,
        isSample,
        folder,
        data: new DiskFolder(await this.dataFolder(id)),
        hide: () => this.settings().files.hide,
        trash: async (paths) => {
          for (const p of paths) await shell.trashItem(path.join(root, ...p.split('/')));
        },
        readGraph: (listFiles, emitter) => new GraphProcess(root, listFiles, emitter),
      },
      this.emitter,
    );
    await project.start();
    const stopWatching = await watchFolder(
      root,
      () => this.settings().files.hide,
      async (changes) => {
        await project.changed(changes.map((c) => ({ ...c, actor: project.attribution.actorFor(c.path) })));
      },
    );
    const now = new Date().toISOString();
    const info: Project = {
      id,
      name: path.basename(root),
      root,
      openedAt: now,
      fileCount: (await project.files.all()).length,
      isSample,
    };
    this.open_ = { info, project, stopWatching };
    const old = this.saved.find((p) => p.id === id);
    await this.remember([
      {
        id,
        name: info.name,
        root,
        lastOpenedAt: now,
        fileCount: info.fileCount,
        isSample,
        pinned: old?.pinned ?? false,
      },
      ...this.saved.filter((p) => p.id !== id),
    ]);
    this.emitter.emit('projects:opened', info);
    return info;
  }
  private async dataFolder(id: string) {
    const folder = path.join(this.dataRoot, 'projects', id);
    await fs.mkdir(folder, { recursive: true });
    return folder;
  }
  private async remember(next: Saved) {
    this.saved = next.slice(0, 30);
    await this.file.write(this.saved);
    this.emitter.emit('projects:recent-changed', await this.recent());
  }
  async create({ parent, name }: { parent: string; name: string }) {
    const clean = name.trim();
    if (!clean || /[<>:"/\\|?*]/.test(clean) || /[. ]$/.test(clean)) {
      throw new AppError(
        'bad-name',
        "Windows doesn't allow that name.",
        'Try letters, numbers, spaces and dashes.',
      );
    }
    const root = path.join(parent, clean);
    await fs.mkdir(root).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST')
        throw new AppError('name-taken', `There's already a folder called ${clean} there.`);
      throw error;
    });
    return this.open(root);
  }
  async openSample() {
    const root = path.join(app.getPath('documents'), 'Kettle');
    const source = path.join(
      app.isPackaged ? process.resourcesPath : app.getAppPath(),
      app.isPackaged ? 'sample' : 'resources/sample',
      'kettle',
    );
    if (!(await fs.stat(root).catch(() => null))) {
      await fs.cp(source, root, { recursive: true });
      await fs.rename(path.join(root, 'gitignore.txt'), path.join(root, '.gitignore'));
    }
    const id = createHash('sha256')
      .update(process.platform === 'win32' ? root.toLowerCase() : root)
      .digest('hex')
      .slice(0, 16);
    if (this.open_?.info.id === id) return this.open_.info;
    await this.close();
    return this.start(root, id, true);
  }
  async close() {
    const open = this.open_;
    if (!open) return;
    this.open_ = null;
    await open.stopWatching();
    await open.project.stop();
    this.emitter.emit('projects:closed', { id: open.info.id });
  }
  async forget(id: string) {
    await this.remember(this.saved.filter((p) => p.id !== id));
  }
  async pin(id: string, pinned: boolean) {
    await this.remember(this.saved.map((p) => (p.id === id ? { ...p, pinned } : p)));
  }
}
