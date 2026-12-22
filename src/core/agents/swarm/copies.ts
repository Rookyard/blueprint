/** An agent's own copy of the project, and bringing its work back without losing anyone's. */
import ignore, { type Ignore } from 'ignore';
import type { Actor, Conflict, CopyPlan, NoteDraft, ProjectPath } from '../../../shared';
import { AppError, baseName, joinPath, newId } from '../../../shared';
import { looksPrivate } from '../../files/guarded';
import { rewrite, textOf } from '../../files/text';
import { type Folder, looksBinary, sha256, toBytes, toText } from '../../platform';
import type { OpenProject } from '../../project';
import { hasMarks } from './marks';
import { merge3 } from './merge';

/** What the desktop adds: quick copying, and a link to installed packages instead of a copy. */
export interface CopyHost {
  write(root: string, path: ProjectPath, bytes: Uint8Array): Promise<void>;
  /** Makes `at` lead to the folder `target`, without copying it. */
  link(target: string, at: string): Promise<void>;
  /** Removes a copy for good, and never follows its links. */
  remove(root: string): Promise<void>;
}

/** A folder inside another one. */
export class SubFolder implements Folder {
  readonly label: string;
  readonly root?: string;
  constructor(
    private parent: Folder,
    private at: string,
  ) {
    this.label = baseName(at);
    if (parent.root) {
      const slash = parent.root.includes('\\') ? '\\' : '/';
      this.root = [parent.root, ...at.split('/')].join(slash);
    }
  }
  private in = (path: string) => joinPath(this.at, joinPath(path));
  stat = (path: string) => this.parent.stat(this.in(path));
  list = (path: string) => this.parent.list(this.in(path));
  read = (...[path, ...more]: Parameters<Folder['read']>) => this.parent.read(this.in(path), ...more);
  write = (path: string, bytes: Uint8Array, over?: Uint8Array | null) =>
    this.parent.write(this.in(path), bytes, over);
  append = (path: string, bytes: Uint8Array) => this.parent.append(this.in(path), bytes);
  makeFolder = (path: string) => this.parent.makeFolder(this.in(path));
  removeEmpty = (path: string) => this.parent.removeEmpty(this.in(path));
  move = (from: string, to: string) => this.parent.move(this.in(from), this.in(to));
  remove = (path: string) => this.parent.remove(this.in(path));
}

const LINKED = 'node_modules';
const NEVER = new Set(['.git', LINKED]);
/** Names that usually hold passwords or keys. */
const PRIVATE =
  /(^\.env(\..+)?$)|(\.(pem|key|p12|pfx|keystore)$)|(^(secrets?|credentials)(\..+)?$)|(^\.npmrc$)/i;

/**
 * Every file git would track, by the project's own .gitignore files. Private ones are listed apart:
 * `ignored` by git, or `open` when nobody told git about them yet.
 */
export async function trackedFiles(folder: Folder, hide: string[] = []) {
  const files: ProjectPath[] = [];
  const ignoredOnes: ProjectPath[] = [];
  const open: ProjectPath[] = [];
  const hidden = new Set([...hide, ...NEVER]);
  const walk = async (at: ProjectPath, rules: Array<{ at: ProjectPath; rule: Ignore }>) => {
    const bytes = await folder.read(joinPath(at, '.gitignore'));
    const here = bytes ? [...rules, { at, rule: ignore().add(toText(bytes)) }] : rules;
    const ignored = (path: ProjectPath, isFolder: boolean) => {
      let out = false;
      for (const { at: base, rule } of here) {
        const relative = base === '' ? path : path.slice(base.length + 1);
        const said = rule.test(isFolder ? `${relative}/` : relative);
        if (said.ignored) out = true;
        else if (said.unignored) out = false;
      }
      return out;
    };
    for (const item of await folder.list(at)) {
      if (hidden.has(item.name) || item.isLink) continue;
      const path = joinPath(at, item.name);
      const isFolder = item.kind === 'folder';
      if (ignored(path, isFolder)) {
        if (!isFolder && (PRIVATE.test(item.name) || looksPrivate(path))) ignoredOnes.push(path);
      } else if (isFolder) await walk(path, here);
      else if (looksPrivate(path)) open.push(path);
      else files.push(path);
    }
  };
  await walk('', []);
  return { files: files.sort(), open: open.sort(), leftOut: [...ignoredOnes, ...open].sort() };
}

export async function planCopy(project: OpenProject, hide: string[]): Promise<CopyPlan> {
  const { files, leftOut } = await trackedFiles(project.folder, hide);
  let bytes = 0;
  for (const path of files) bytes += (await project.folder.stat(path))?.size ?? 0;
  return { files: files.length, bytes, leftOut };
}

interface Kept {
  /** sha-256 of the project's version this copy started from. */
  hash: string;
  size: number;
  modifiedAt: number;
  /** Set when this version came later than the copy: the moment that has it. */
  momentId?: string;
}
interface Manifest {
  /** The point on the timeline that still has every file as it was copied. */
  momentId: string | null;
  files: Record<ProjectPath, Kept>;
  /** Left out by git but copied because the person said so. Never brought back. */
  extra: ProjectPath[];
}

export interface MergeOutcome {
  merged: ProjectPath[];
  conflicts: ProjectPath[];
  momentId?: string;
}

export class OwnCopy {
  readonly folder: SubFolder;
  private manifest: Manifest = { momentId: null, files: {}, extra: [] };
  notes: NoteDraft[] = [];

  constructor(
    private project: OpenProject,
    readonly sessionId: string,
    private hide: string[],
    private host?: CopyHost,
  ) {
    this.folder = new SubFolder(project.data, `copies/${sessionId}/${this.label()}`);
  }
  private label() {
    const name = this.project.root?.split(/[\\/]/).filter(Boolean).at(-1) ?? 'project';
    return name.replace(/[^\w.-]+/g, '-') || 'project';
  }
  get root() {
    return this.folder.root ?? null;
  }

  async make(momentId: string | null, alsoCopy: ProjectPath[] = []) {
    const { project, folder, host } = this;
    const { files, open, leftOut } = await trackedFiles(project.folder, this.hide);
    const chosen = leftOut.filter((path) => alsoCopy.includes(path));
    const extra = chosen.filter((path) => !open.includes(path));
    this.manifest = { momentId, files: {}, extra };
    const all = [...files, ...chosen];
    const copyOne = async (path: ProjectPath) => {
      const bytes = await project.folder.read(path);
      if (!bytes) return;
      if (host && folder.root) await host.write(folder.root, path, bytes);
      else await folder.write(path, bytes);
      if (!extra.includes(path)) await this.remember(path, bytes);
    };
    for (let i = 0; i < all.length; i += 24) await Promise.all(all.slice(i, i + 24).map(copyOne));
    const packages = await project.folder.stat(LINKED);
    if (packages?.kind === 'folder' && host && project.root && folder.root) {
      const slash = project.root.includes('\\') ? '\\' : '/';
      // Without it the agent can still work, it just can't run the project's own tools.
      await host
        .link(`${project.root}${slash}${LINKED}`, `${folder.root}${slash}${LINKED}`)
        .catch((error) => console.error("[copies] Couldn't link the packages.", error));
    }
    await this.save();
  }
  private async remember(path: ProjectPath, bytes: Uint8Array | null) {
    if (!bytes) {
      delete this.manifest.files[path];
      return;
    }
    const stat = await this.folder.stat(path);
    this.manifest.files[path] = {
      hash: await sha256(bytes),
      size: stat?.size ?? bytes.length,
      modifiedAt: stat?.modifiedAt ?? 0,
    };
  }
  private file = () => `copies/${this.sessionId}/copy.json`;
  private save() {
    return this.project.data.write(
      this.file(),
      toBytes(JSON.stringify({ ...this.manifest, notes: this.notes })),
    );
  }
  /** Reads what an earlier run of the app left. False when there's nothing usable. */
  async load(): Promise<boolean> {
    const bytes = await this.project.data.read(this.file());
    if (!bytes) return false;
    try {
      const { notes, ...manifest } = JSON.parse(toText(bytes)) as Manifest & { notes?: NoteDraft[] };
      this.manifest = manifest;
      this.notes = notes ?? [];
      return true;
    } catch {
      return false;
    }
  }
  async keepNote(draft: NoteDraft) {
    this.notes.push(draft);
    await this.save();
  }
  async remove() {
    if (this.host && this.folder.root) await this.host.remove(this.folder.root);
    await this.project.data.remove(`copies/${this.sessionId}`);
  }

  /** Files this agent changed, added or removed compared to what it started from. */
  async changed(): Promise<ProjectPath[]> {
    const { files: tracked, open } = await trackedFiles(this.folder, this.hide);
    const files = [...tracked, ...open];
    const there = new Set(files);
    const { files: base, extra } = this.manifest;
    const changed = Object.keys(base).filter((path) => !there.has(path));
    for (const path of files) {
      if (extra.includes(path)) continue;
      const kept = base[path];
      const stat = kept && (await this.folder.stat(path));
      if (kept && stat && stat.size === kept.size && stat.modifiedAt === kept.modifiedAt) continue;
      const bytes = await this.folder.read(path);
      if (!bytes) continue;
      if (kept && (await sha256(bytes)) === kept.hash) {
        await this.remember(path, bytes);
        continue;
      }
      changed.push(path);
    }
    return changed.sort();
  }

  private async baseText(path: ProjectPath): Promise<string | null> {
    const kept = this.manifest.files[path];
    const momentId = kept?.momentId ?? this.manifest.momentId;
    if (!kept || !momentId) return null;
    try {
      const { text, exists } = await this.project.history.fileAt(momentId, path, 'after');
      if (!exists || text === null) return null;
      return (await sha256(toBytes(text))) === kept.hash ? text : null;
    } catch {
      return null;
    }
  }

  /**
   * Brings the work into the project as one moment. A file goes in only when nothing of the
   * project's own newer version is lost by it. The others are conflicts, and stay untouched.
   */
  async merge(actor: Actor, title: string, detail: string): Promise<MergeOutcome> {
    const { project, folder } = this;
    const changed = await this.changed();
    const conflicts: ProjectPath[] = [];
    const ready: Array<{ path: ProjectPath; from: string | null; bytes: Uint8Array | null }> = [];

    for (const path of changed) {
      const kept = this.manifest.files[path];
      const [mine, theirs] = [await folder.read(path), await project.folder.read(path)];
      const theirHash = theirs ? await sha256(theirs) : null;
      const mineHash = mine ? await sha256(mine) : null;
      if (theirHash === mineHash) {
        await this.remember(path, mine);
        continue;
      }
      // It got both versions to put together and didn't finish. That isn't code yet.
      if (mine && hasMarks(textOf(mine)) && !(theirs && hasMarks(textOf(theirs)))) {
        conflicts.push(path);
        continue;
      }
      if (theirHash === (kept?.hash ?? null)) {
        ready.push({ path, from: theirHash, bytes: mine });
        continue;
      }
      // Both sides changed it. Only two texts with a known start can be put together.
      const base =
        mine && theirs && !looksBinary(mine) && !looksBinary(theirs) ? await this.baseText(path) : null;
      const both = base !== null && mine && theirs ? merge3(base, toText(mine), toText(theirs)) : null;
      if (both?.ok) ready.push({ path, from: theirHash, bytes: rewrite(both.text, theirs) });
      else conflicts.push(path);
    }

    const merged: ProjectPath[] = [];
    let momentId: string | undefined;
    if (ready.length > 0) {
      momentId = await this.asOneMoment(actor, title, detail, async (put) => {
        for (const { path, from, bytes } of ready) {
          // The person may have typed into it a moment ago. Then it isn't ours to write.
          const today = await project.folder.read(path);
          if ((today ? await sha256(today) : null) !== from) {
            conflicts.push(path);
            continue;
          }
          try {
            await put(path, bytes, today);
          } catch (error) {
            project.attribution.forget(path);
            if (!(error instanceof AppError && error.code === 'changed-on-disk')) throw error;
            conflicts.push(path);
            continue;
          }
          if (bytes) await folder.write(path, bytes);
          await this.remember(path, bytes);
          merged.push(path);
        }
      });
      for (const path of merged) {
        const kept = this.manifest.files[path];
        if (kept) kept.momentId = momentId;
      }
    }
    const notes = this.notes.filter(
      (n) => !conflicts.includes(n.path) && (merged.includes(n.path) || !changed.includes(n.path)),
    );
    this.notes = this.notes.filter((n) => !notes.includes(n));
    for (const draft of notes) await project.notes.add(draft, actor, momentId);
    await this.save();
    return { merged, conflicts: conflicts.sort(), momentId };
  }

  private async asOneMoment(
    actor: Actor,
    title: string,
    detail: string,
    work: (
      put: (path: ProjectPath, bytes: Uint8Array | null, over?: Uint8Array | null) => Promise<void>,
    ) => Promise<void>,
  ): Promise<string | undefined> {
    const { project } = this;
    // The timeline groups changes by conversation, so this one gets a name of its own.
    const sessionId = actor.kind === 'agent' ? actor.sessionId : newId('merge');
    await project.history.beginTurn({ sessionId, actor, title, detail });
    let problem: unknown;
    try {
      await work(async (path, bytes, over) => {
        await project.history.lookBefore([path]);
        const was = await project.folder.stat(path);
        project.attribution.expect(path, actor);
        if (bytes) await project.folder.write(path, bytes, over);
        else await project.folder.remove(path);
        await project.changed([
          { path, type: !bytes ? 'removed' : was ? 'changed' : 'added', kind: 'file', actor },
        ]);
      });
    } catch (error) {
      problem = error;
    }
    // What did go in belongs on the timeline, even when a later file failed.
    const moment = await project.history.endTurn(sessionId);
    if (problem) throw problem;
    return moment?.id;
  }

  async conflict(path: ProjectPath): Promise<Conflict> {
    const text = async (folder: Folder) => {
      const bytes = await folder.read(path);
      return bytes && textOf(bytes);
    };
    return { path, project: await text(this.project.folder), agent: await text(this.folder) };
  }

  /** The person decided. Returns the moment when the project changed. */
  async settle(path: ProjectPath, keep: 'project' | 'agent', actor: Actor, title: string) {
    const { project, folder } = this;
    const theirs = await project.folder.read(path);
    let momentId: string | undefined;
    if (keep === 'project') {
      if (theirs) await folder.write(path, theirs);
      else await folder.remove(path);
      await this.remember(path, theirs);
    } else {
      const mine = await folder.read(path);
      momentId = await this.asOneMoment(actor, title, '', (put) => put(path, mine));
      await this.remember(path, mine);
    }
    await this.save();
    return momentId;
  }

  /**
   * Puts both versions into the agent's copy, one after the other where they clash, so the agent
   * can sort it out. After that its copy counts as starting from the project's version.
   */
  async handBack(path: ProjectPath, agentName: string): Promise<'marked' | 'took-project'> {
    const { project, folder } = this;
    const [mine, theirs] = [await folder.read(path), await project.folder.read(path)];
    if (!mine || !theirs || looksBinary(mine) || looksBinary(theirs)) {
      throw new AppError(
        'not-text',
        `${baseName(path)} can't be put together line by line.`,
        'Pick one of the two versions.',
      );
    }
    const base = (await this.baseText(path)) ?? '';
    const both = merge3(base, textOf(mine) ?? '', textOf(theirs) ?? '', {
      mine: agentName,
      theirs: 'project',
    });
    await folder.write(path, rewrite(both.ok ? both.text : both.marked, theirs));
    const kept = this.manifest.files[path];
    this.manifest.files[path] = {
      hash: await sha256(theirs),
      size: kept?.size ?? -1,
      modifiedAt: -1,
    };
    await this.save();
    return both.ok && !hasMarks(both.text) ? 'took-project' : 'marked';
  }
}
