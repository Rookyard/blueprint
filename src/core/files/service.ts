/** v0 of project files. Owned by the `files` area. */
import type {
  Actor,
  FileChange,
  FileContent,
  FileEntry,
  FilesApi,
  ProjectPath,
  SaveResult,
  SearchHit,
  SearchQuery,
} from '../../shared';
import { AppError, baseName, folderOf, joinPath, toProjectPath } from '../../shared';
import { type Folder, looksBinary, sha256, toBytes, toText } from '../platform';
import type { Attribution } from '../ports';
import { pictureOf } from './picture';

const TOO_BIG = 4 * 1024 * 1024;
const you: Actor = { kind: 'you' };

export interface FilesOptions {
  hide: () => string[];
  /** Moves to the Recycle Bin on the desktop. */
  trash: (paths: ProjectPath[]) => Promise<void>;
  attribution: Attribution;
  /** Tells the project right away, without waiting for the folder watcher to notice. */
  changed: (changes: FileChange[]) => Promise<void>;
}

export class FilesService implements FilesApi {
  constructor(
    private folder: Folder,
    private options: FilesOptions,
  ) {}

  private async report(path: ProjectPath, type: FileChange['type'], kind: FileChange['kind'] = 'file') {
    this.options.attribution.expect(path, you);
    await this.options.changed([{ path, type, kind, actor: you }]);
  }

  async list(folder: ProjectPath): Promise<FileEntry[]> {
    const at = toProjectPath(folder);
    const hide = new Set(this.options.hide());
    const entries: FileEntry[] = [];
    for (const item of await this.folder.list(at)) {
      if (hide.has(item.name)) continue;
      const path = joinPath(at, item.name);
      const stat = await this.folder.stat(path);
      entries.push({
        path,
        name: item.name,
        kind: item.kind,
        size: stat?.size ?? 0,
        modifiedAt: stat?.modifiedAt ?? 0,
        ignored: false,
        isLink: item.isLink,
      });
    }
    return entries.sort(
      (a, b) =>
        Number(a.kind === 'file') - Number(b.kind === 'file') ||
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    );
  }

  async all(): Promise<ProjectPath[]> {
    const found: ProjectPath[] = [];
    const walk = async (folder: ProjectPath): Promise<void> => {
      for (const entry of await this.list(folder)) {
        if (entry.kind === 'file') found.push(entry.path);
        else if (!entry.isLink) await walk(entry.path);
      }
    };
    await walk('');
    return found;
  }

  async read(input: ProjectPath): Promise<FileContent> {
    const path = toProjectPath(input);
    const bytes = await this.folder.read(path);
    if (!bytes) throw new AppError('no-file', `${baseName(path)} isn't there anymore.`);
    const base = { path, hash: await sha256(bytes), size: bytes.length, readonly: false };
    if (bytes.length > TOO_BIG) return { ...base, text: null, reason: 'too-big', eol: 'lf' };
    if (looksBinary(bytes)) {
      return { ...base, text: null, reason: 'binary', eol: 'lf', picture: pictureOf(path, bytes) };
    }
    const raw = toText(bytes);
    const eol = raw.includes('\r\n') ? 'crlf' : 'lf';
    return { ...base, text: raw.replace(/\r\n/g, '\n'), eol };
  }

  async save(input: Parameters<FilesApi['save']>[0]): Promise<SaveResult> {
    const path = toProjectPath(input.path);
    const now = await this.folder.read(path);
    const diskHash = now ? await sha256(now) : null;
    if (diskHash !== input.baseHash) return { ok: false, reason: 'changed-on-disk', diskHash };
    const text = input.eol === 'crlf' ? input.text.replace(/\n/g, '\r\n') : input.text;
    const bytes = toBytes(text);
    this.options.attribution.expect(path, you);
    await this.folder.write(path, bytes);
    await this.report(path, now ? 'changed' : 'added');
    return { ok: true, hash: await sha256(bytes) };
  }

  private async entry(path: ProjectPath): Promise<FileEntry> {
    const found = (await this.list(folderOf(path))).find((e) => e.path === path);
    if (!found) throw new AppError('no-file', `${baseName(path)} isn't there anymore.`);
    return found;
  }
  private async mustBeFree(path: ProjectPath) {
    if (await this.folder.stat(path)) {
      throw new AppError('name-taken', `There's already something called ${baseName(path)} here.`);
    }
  }
  async createFile(input: ProjectPath, text = '') {
    const path = toProjectPath(input);
    await this.mustBeFree(path);
    await this.folder.write(path, toBytes(text));
    await this.report(path, 'added');
    return this.entry(path);
  }
  async createFolder(input: ProjectPath) {
    const path = toProjectPath(input);
    await this.mustBeFree(path);
    await this.folder.makeFolder(path);
    await this.report(path, 'added', 'folder');
    return this.entry(path);
  }
  async move(fromInput: ProjectPath, toInput: ProjectPath) {
    const from = toProjectPath(fromInput);
    const to = toProjectPath(toInput);
    await this.mustBeFree(to);
    await this.folder.move(from, to);
    await this.report(from, 'removed');
    await this.report(to, 'added');
    return this.entry(to);
  }
  async duplicate(input: ProjectPath) {
    const path = toProjectPath(input);
    const bytes = await this.folder.read(path);
    if (!bytes) throw new AppError('no-file', `${baseName(path)} isn't there anymore.`);
    const dot = baseName(path).lastIndexOf('.');
    const stem = dot > 0 ? baseName(path).slice(0, dot) : baseName(path);
    const ext = dot > 0 ? baseName(path).slice(dot) : '';
    let copy = '';
    for (let n = 1; copy === '' || (await this.folder.stat(copy)); n++) {
      copy = joinPath(folderOf(path), `${stem} copy${n > 1 ? ` ${n}` : ''}${ext}`);
    }
    await this.folder.write(copy, bytes);
    await this.report(copy, 'added');
    return this.entry(copy);
  }
  async trash(paths: ProjectPath[]) {
    const clean = paths.map(toProjectPath);
    if (clean.includes('')) throw new AppError('no', "The project's own folder can't be moved to the bin.");
    await this.options.trash(clean);
    for (const path of clean) await this.report(path, 'removed');
  }
  async search(query: SearchQuery) {
    const hits: SearchHit[] = [];
    const limit = query.limit ?? 500;
    const source = query.regex ? query.text : query.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(
      query.wholeWord ? `\\b(?:${source})\\b` : source,
      query.caseSensitive ? 'g' : 'gi',
    );
    for (const path of query.text ? await this.all() : []) {
      const bytes = await this.folder.read(path);
      if (!bytes || looksBinary(bytes) || bytes.length > TOO_BIG) continue;
      const lines = toText(bytes).split(/\r?\n/);
      for (const [index, line] of lines.entries()) {
        for (const match of line.matchAll(pattern)) {
          if (match[0] === '') break;
          if (hits.length >= limit) return { hits, more: true };
          const start = { line: index + 1, column: match.index };
          hits.push({
            path,
            line: line.slice(0, 300),
            range: { start, end: { line: index + 1, column: match.index + match[0].length } },
          });
        }
      }
    }
    return { hits, more: false };
  }
}
