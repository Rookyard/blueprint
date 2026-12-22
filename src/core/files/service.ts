/** The project's files: reading, saving, moving and searching. The one place that changes them by hand. */
import type {
  Actor,
  FileChange,
  FileContent,
  FileEntry,
  FilesApi,
  ProjectPath,
  ReplaceInput,
  ReplaceResult,
  SaveResult,
  SearchHit,
  SearchQuery,
} from '../../shared';
import {
  AppError,
  baseName,
  extensionOf,
  folderOf,
  isInside,
  joinPath,
  system,
  toProjectPath,
} from '../../shared';
import { type FileStat, type Folder, sha256 } from '../platform';
import type { Attribution } from '../ports';
import { RULES_FILE } from './ignore';
import { copyName, problemWithName } from './names';
import { mapSome, Pace, Queue } from './pace';
import { finderFor, searchFiles } from './search';
import { base64, decode, encode, eolOf, withEndings, withPlainEndings } from './text';
import { Walker } from './walk';

/** The same size the timeline keeps by default: whatever can be edited can be brought back. */
const TOO_BIG = 5 * 1024 * 1024;
const AT_ONCE = 32;
/** A list this old is read again before searching, in case a change went unnoticed. */
const LIST_AGE = 10_000;
const you: Actor = { kind: 'you' };
/** Pictures that can be shown, with what a browser calls them. */
const PICTURES: Record<string, string> = {
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  gif: 'gif',
  webp: 'webp',
  avif: 'avif',
  bmp: 'bmp',
  ico: 'x-icon',
};

export interface FilesOptions {
  hide: () => string[];
  /** Moves to the Recycle Bin on the desktop. */
  trash: (paths: ProjectPath[]) => Promise<void>;
  attribution: Attribution;
  /** Before writing over a file, so the timeline has what's there even when nobody noticed it yet. */
  before?: (paths: ProjectPath[]) => Promise<void>;
  /** Tells the project right away, without waiting for the folder watcher to notice. */
  changed: (changes: FileChange[]) => Promise<void>;
}
type Told = Omit<FileChange, 'actor'>;

export class FilesService implements FilesApi {
  private walker: Walker;
  private changes = new Queue();
  private searches = 0;
  private listed: { files: Promise<ProjectPath[]>; at: number } | null = null;

  constructor(
    private folder: Folder,
    private options: FilesOptions,
  ) {
    this.walker = new Walker(folder, options.hide);
  }

  /** Changes asked for from now on wait for this, whether it ends well or not. */
  holdUntil(done: Promise<unknown>): void {
    void this.changes.run(() => done).catch(() => {});
  }

  /** The project calls this with every change, whoever made it. */
  noticed(changes: ReadonlyArray<Pick<FileChange, 'path' | 'type'>>): void {
    if (changes.some((c) => c.type !== 'changed' || baseName(c.path) === RULES_FILE)) this.listed = null;
  }

  // Looking

  async list(input: ProjectPath): Promise<FileEntry[]> {
    const at = toProjectPath(input);
    const found = await this.walker.look(await this.walker.rules.inside(at));
    if (at === '' && found.length === 0 && !(await this.folder.stat(''))) {
      throw new AppError(
        'no-folder',
        "The project's folder isn't there anymore.",
        'It may have been moved or renamed, or its drive was unplugged.',
      );
    }
    return mapSome(found, AT_ONCE, async (item) => {
      const stat = await this.folder.stat(item.path).catch(() => null);
      return { ...item, size: stat?.size ?? 0, modifiedAt: stat?.modifiedAt ?? 0 };
    });
  }
  all(): Promise<ProjectPath[]> {
    return this.walker.files();
  }
  /** Folders that couldn't be opened when everything was last listed. */
  get shut(): ProjectPath[] {
    return [...this.walker.shut];
  }
  /**
   * Removes what a write that never finished left in the project, for example when the power went out.
   * Call it when nobody writes yet. What's still there unchanged after a while isn't being written.
   */
  async tidy(patience = 10_000): Promise<void> {
    const left = [...this.walker.halfWritten];
    const time = async (path: ProjectPath) =>
      (await this.folder.stat(path).catch(() => null))?.modifiedAt ?? null;
    const before = await mapSome(left, AT_ONCE, time);
    if (left.length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, patience));
    await mapSome(left, AT_ONCE, async (path, i) => {
      const now = await time(path);
      if (now !== null && now === before[i]) await this.folder.remove(path).catch(() => {});
    });
  }

  async read(input: ProjectPath): Promise<FileContent> {
    const path = toProjectPath(input);
    const stat = await this.folder.stat(path);
    if (!stat) throw gone(path);
    if (stat.kind === 'folder') throw new AppError('is-folder', `${baseName(path)} is a folder.`);
    const base = { path, size: stat.size, readonly: stat.readonly ?? false, eol: 'lf' as const };
    if (stat.size > TOO_BIG) return { ...base, text: null, reason: 'too-big', hash: '' };
    const bytes = await this.folder.read(path);
    if (!bytes) throw gone(path);
    const known = { ...base, size: bytes.length, hash: await sha256(bytes) };
    const decoded = decode(bytes);
    if (!decoded) {
      const type = PICTURES[extensionOf(path)];
      const picture = type && { picture: `data:image/${type};base64,${base64(bytes)}` };
      return { ...known, text: null, reason: 'binary', ...picture };
    }
    return { ...known, text: withPlainEndings(decoded.raw), eol: eolOf(decoded.raw) };
  }

  async search(query: SearchQuery): Promise<{ hits: SearchHit[]; more: boolean }> {
    const mine = ++this.searches;
    return searchFiles(query, {
      files: () => this.recentList(),
      read: (path) => this.textOf(path),
      outdated: () => mine !== this.searches,
    });
  }
  /** Typing in the search field asks again and again, so the list is kept until something changes. */
  private recentList(): Promise<ProjectPath[]> {
    if (!this.listed || Date.now() - this.listed.at > LIST_AGE) {
      const files = this.all();
      this.listed = { files, at: Date.now() };
      files.catch(() => {
        this.listed = null;
      });
    }
    return this.listed.files;
  }
  private async textOf(path: ProjectPath): Promise<string | null> {
    const bytes = await this.folder.read(path, TOO_BIG);
    const decoded = bytes && bytes.length <= TOO_BIG && decode(bytes);
    return decoded ? withPlainEndings(decoded.raw) : null;
  }

  // Changing

  async save(input: Parameters<FilesApi['save']>[0]): Promise<SaveResult> {
    const path = toProjectPath(input.path);
    const { result, told } = await this.changes.run(async () => {
      await this.lookBefore([path]);
      const now = await this.folder.read(path);
      const diskHash = now ? await sha256(now) : null;
      if (diskHash !== input.baseHash) {
        return { result: { ok: false, reason: 'changed-on-disk', diskHash } as const, told: [] };
      }
      const folders = now ? [] : await this.newFolders(path);
      if (now) await this.mayWrite(path);
      const before = now ? decode(now) : null;
      if (now && !before) {
        throw new AppError('not-text', `${baseName(path)} isn't a text file, so it can't be saved as one.`);
      }
      const raw = withEndings(input.text, input.eol, before?.raw ?? null);
      const bytes = encode(raw, before ?? { encoding: 'utf-8', mark: false });
      const hash = await sha256(bytes);
      if (hash === diskHash) return { result: { ok: true, hash } as const, told: [] };
      this.options.attribution.expect(path, you);
      try {
        await this.folder.write(path, bytes, now);
      } catch (error) {
        this.options.attribution.forget(path);
        if (!(error instanceof AppError && error.code === 'changed-on-disk')) throw error;
        const there = await this.folder.read(path);
        const diskHash = there ? await sha256(there) : null;
        return { result: { ok: false, reason: 'changed-on-disk', diskHash } as const, told: [] };
      }
      const change: Told = { path, type: now ? 'changed' : 'added', kind: 'file' };
      return { result: { ok: true, hash } as const, told: [...folders, change] };
    });
    await this.tell(told);
    return result;
  }

  async createFile(input: ProjectPath, text = ''): Promise<FileEntry> {
    const path = toProjectPath(input);
    const told = await this.changes.run(async () => {
      const folders = await this.newFolders(path);
      await this.mustBeFree(path);
      this.options.attribution.expect(path, you);
      await this.folder.write(path, encode(text, { encoding: 'utf-8', mark: false }), null);
      return [...folders, { path, type: 'added', kind: 'file' } satisfies Told];
    });
    await this.tell(told);
    return this.entry(path);
  }
  async createFolder(input: ProjectPath): Promise<FileEntry> {
    const path = toProjectPath(input);
    const told = await this.changes.run(async () => {
      const folders = await this.newFolders(path);
      await this.mustBeFree(path);
      await this.folder.makeFolder(path);
      return [...folders, { path, type: 'added', kind: 'folder' } satisfies Told];
    });
    await this.tell(told);
    return this.entry(path);
  }

  async move(fromInput: ProjectPath, toInput: ProjectPath): Promise<FileEntry> {
    const from = toProjectPath(fromInput);
    const to = toProjectPath(toInput);
    if (from === '') throw new AppError('no', "The project's own folder can't be moved from here.");
    if (from === to) return this.entry(from);
    const told = await this.changes.run(async () => {
      const stat = await this.folder.stat(from);
      if (!stat) throw gone(from);
      if (isInside(to, from)) {
        throw new AppError('inside-itself', `${baseName(from)} can't be moved into itself.`);
      }
      const folders = await this.newFolders(to);
      // `cart.ts` to `Cart.ts`: Windows says the new name is taken, by the very same file.
      if (from.toLowerCase() !== to.toLowerCase() || (await this.hasExactly(to))) await this.mustBeFree(to);
      const before = await this.under(from, stat);
      for (const { path } of before) {
        this.options.attribution.expect(path, you);
        this.options.attribution.expect(to + path.slice(from.length), you);
      }
      await this.folder.move(from, to);
      const known = new Set(before.map((item) => item.path));
      const after = await this.under(to, stat);
      return [
        ...before.map((item): Told => ({ ...item, type: 'removed' })),
        ...folders,
        ...after.map((item): Told => {
          const old = from + item.path.slice(to.length);
          return { ...item, type: 'added', ...(known.has(old) ? { from: old } : {}) };
        }),
      ];
    });
    await this.tell(told);
    return this.entry(to);
  }

  async duplicate(input: ProjectPath): Promise<FileEntry> {
    const path = toProjectPath(input);
    return this.copyTo(path, folderOf(path), true);
  }
  async copy(fromInput: ProjectPath, intoInput: ProjectPath): Promise<FileEntry> {
    return this.copyTo(toProjectPath(fromInput), toProjectPath(intoInput), false);
  }
  private async copyTo(from: ProjectPath, into: ProjectPath, rename: boolean): Promise<FileEntry> {
    if (from === '') throw new AppError('no', "The whole project can't be copied into itself.");
    if (isInside(into, from)) {
      throw new AppError('inside-itself', `${baseName(from)} can't be copied into itself.`);
    }
    const { to, told } = await this.changes.run(async () => {
      const stat = await this.folder.stat(from);
      if (!stat) throw gone(from);
      const isFolder = stat.kind === 'folder';
      const name = baseName(from);
      let to = joinPath(into, name);
      for (let n = 1; (n === 1 && rename) || (await this.folder.stat(to)); n++) {
        to = joinPath(into, copyName(name, n, isFolder));
        if (!(await this.folder.stat(to))) break;
      }
      const told: Told[] = await this.newFolders(to);
      if (isFolder) {
        await this.folder.makeFolder(to);
        told.push({ path: to, type: 'added', kind: 'folder' });
        await this.copyInside(from, to, told);
      } else await this.copyFile(from, to, told);
      return { to, told };
    });
    await this.tell(told);
    return this.entry(to);
  }
  /** Everything but links and what's on the hide list, so `.env` comes along and `node_modules` doesn't. */
  private async copyInside(from: ProjectPath, to: ProjectPath, told: Told[]): Promise<void> {
    for (const { name, kind, isLink } of await this.folder.list(from)) {
      const path = joinPath(from, name);
      if (isLink || this.walker.rules.hides(path, name, kind === 'folder')) continue;
      const target = joinPath(to, name);
      if (kind === 'file') await this.copyFile(path, target, told);
      else {
        await this.folder.makeFolder(target);
        told.push({ path: target, type: 'added', kind });
        await this.copyInside(path, target, told);
      }
    }
  }
  private async copyFile(from: ProjectPath, to: ProjectPath, told: Told[]): Promise<void> {
    const bytes = await this.folder.read(from);
    if (!bytes) return;
    this.options.attribution.expect(to, you);
    await this.folder.write(to, bytes);
    told.push({ path: to, type: 'added', kind: 'file' });
  }

  async trash(inputs: ProjectPath[]): Promise<void> {
    const all = [...new Set(inputs.map(toProjectPath))];
    if (all.includes(''))
      throw new AppError('no', `The project's own folder can't go to the ${system.trash}.`);
    // A folder takes its contents along, so they aren't moved a second time.
    const paths = all.filter((path) => !all.some((other) => other !== path && isInside(path, other)));
    const { told, problem } = await this.changes.run(async () => {
      const items: Told[] = [];
      const there: ProjectPath[] = [];
      for (const path of paths) {
        const stat = await this.folder.stat(path);
        if (!stat) continue;
        there.push(path);
        for (const item of await this.under(path, stat)) {
          items.push({ ...item, type: 'removed' });
        }
      }
      if (there.length === 0) throw gone(paths[0] ?? '');
      // Undo gives back what the timeline has, so it should have the very latest.
      await this.lookBefore(
        items.filter((item) => item.kind === 'file' && !item.ignored).map((item) => item.path),
      );
      for (const { path } of items) this.options.attribution.expect(path, you);
      let problem: unknown = null;
      try {
        await this.options.trash(there);
      } catch (error) {
        problem = error;
      }
      if (problem === null) return { told: items, problem };
      // Some may be gone already. Say what really happened, not what was planned.
      const left = new Set<ProjectPath>();
      for (const path of there) if (await this.folder.stat(path)) left.add(path);
      const really = items.filter((item) => ![...left].some((path) => isInside(item.path, path)));
      if (left.size > 0) problem = notTrashed([...left], problem);
      return { told: really, problem: left.size > 0 ? problem : null };
    });
    await this.tell(told);
    if (problem) throw problem;
  }

  async replace({ query, places }: ReplaceInput): Promise<ReplaceResult> {
    const find = finderFor(query);
    const result: ReplaceResult = { replaced: 0, files: [], skipped: [] };
    const told: Told[] = [];
    const pace = new Pace();
    await this.changes.run(async () => {
      for (const { path: input, starts } of places) {
        const path = toProjectPath(input);
        await pace.rest();
        try {
          await this.lookBefore([path]);
          const bytes = await this.folder.read(path);
          const decoded = bytes && decode(bytes);
          if (!decoded) throw gone(path);
          await this.mayWrite(path);
          const text = withPlainEndings(decoded.raw);
          const lines = lineStarts(text);
          const wanted = new Set(starts.map(({ line, column }) => (lines[line - 1] ?? -1) + column));
          const matches = [...find(text)].filter((match) => wanted.has(match.start));
          if (matches.length !== starts.length) {
            throw new AppError('changed', 'It changed since the search.');
          }
          let next = '';
          let at = 0;
          for (const { start, end, becomes = '' } of matches) {
            next += text.slice(at, start) + becomes;
            at = end;
          }
          next += text.slice(at);
          if (next === text) continue;
          this.options.attribution.expect(path, you);
          await this.folder.write(path, encode(withEndings(next, undefined, decoded.raw), decoded), bytes);
          told.push({ path, type: 'changed', kind: 'file' });
          result.files.push(path);
          result.replaced += matches.length;
        } catch (error) {
          result.skipped.push({ path, reason: error instanceof Error ? error.message : String(error) });
        }
      }
    });
    await this.tell(told);
    return result;
  }

  // Checking and telling

  /** Trouble in the timeline is no reason to refuse a save. */
  private async lookBefore(paths: ProjectPath[]): Promise<void> {
    await this.options.before?.(paths).catch((error) => console.error('[files]', error));
  }

  /** All changes of one action go out together, so the timeline gets one moment. */
  private async tell(told: Told[]): Promise<void> {
    if (told.length === 0) return;
    const folders = new Map<ProjectPath, boolean>();
    const changes: FileChange[] = [];
    for (const change of told) {
      const { ignored: known, ...rest } = change;
      // An ignored folder means everything in it is ignored too, so nothing inside has to be looked up.
      const ignored =
        known ||
        isInIgnored(folderOf(change.path), folders) ||
        (known === undefined && (await this.walker.rules.ignoresPath(change.path, change.kind === 'folder')));
      if (change.kind === 'folder') folders.set(change.path, ignored);
      this.options.attribution.expect(change.path, you);
      changes.push({ ...rest, actor: you, ...(ignored ? { ignored } : {}) });
    }
    this.noticed(changes);
    try {
      await this.options.changed(changes);
    } catch (error) {
      // The file is safely on disk. Trouble in the timeline or the blueprint must not look like a failed save.
      console.error('[files] A change was saved but not everyone could be told.', error);
    }
  }

  /** What a file or folder brings along: itself and everything in it that isn't ignored. */
  private async under(path: ProjectPath, stat: FileStat) {
    const kind = stat.kind;
    const ignored = await this.walker.rules.ignoresPath(path, kind === 'folder');
    const self = { path, kind, ignored };
    if (kind === 'file' || stat.isLink || ignored) return [self];
    const inside = await this.walker.everything(path);
    return [self, ...inside.map((item) => ({ path: item.path, kind: item.kind, ignored: false }))];
  }
  /** Checks the name, and gives the folders that will have to be made on the way there. */
  private async newFolders(path: ProjectPath): Promise<Told[]> {
    const told: Told[] = [];
    if (path === '') throw new AppError('bad-name', 'Type a name first.');
    const parts = path.split('/');
    for (const [i, name] of parts.entries()) {
      const at = parts.slice(0, i + 1).join('/');
      const isLast = i === parts.length - 1;
      const stat = told.length > 0 ? null : await this.folder.stat(at);
      if (!isLast && stat?.kind === 'folder') continue;
      if (!isLast && stat) {
        throw new AppError('not-a-folder', `${name} is a file, so nothing can go inside it.`);
      }
      const problem = problemWithName(name);
      if (problem && !stat) throw new AppError('bad-name', problem, 'Try letters, numbers and dashes.');
      if (!isLast) told.push({ path: at, type: 'added', kind: 'folder' });
    }
    return told;
  }
  private async mustBeFree(path: ProjectPath): Promise<void> {
    if (await this.folder.stat(path)) {
      throw new AppError('name-taken', `There's already something called ${baseName(path)} here.`);
    }
  }
  private async hasExactly(path: ProjectPath): Promise<boolean> {
    return (await this.folder.list(folderOf(path))).some((item) => item.name === baseName(path));
  }
  private async mayWrite(path: ProjectPath): Promise<void> {
    if ((await this.folder.stat(path))?.readonly) {
      throw new AppError(
        'read-only',
        `${baseName(path)} is marked read-only.`,
        'Turn that off in its properties, then try again.',
      );
    }
  }
  private async entry(path: ProjectPath): Promise<FileEntry> {
    const stat = await this.folder.stat(path);
    if (!stat) throw gone(path);
    return {
      path,
      name: baseName(path),
      kind: stat.kind,
      size: stat.size,
      modifiedAt: stat.modifiedAt,
      ignored: await this.walker.rules.ignoresPath(path, stat.kind === 'folder'),
      isLink: stat.isLink,
    };
  }
}

const gone = (path: ProjectPath) => new AppError('no-file', `${baseName(path)} isn't there anymore.`);

function notTrashed(left: ProjectPath[], error: unknown): AppError {
  if (error instanceof AppError) return error;
  const what = left.length === 1 ? baseName(left[0] ?? '') : `${left.length} things`;
  return new AppError(
    'not-trashed',
    `${system.name} couldn't move ${what} to the ${system.trash}.`,
    `Another program may have it open, or the drive has no ${system.trash}.`,
  );
}
function isInIgnored(folder: ProjectPath, known: Map<ProjectPath, boolean>): boolean {
  for (let at = folder; at !== ''; at = folderOf(at)) {
    const ignored = known.get(at);
    if (ignored !== undefined) return ignored;
  }
  return false;
}
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  return starts;
}
