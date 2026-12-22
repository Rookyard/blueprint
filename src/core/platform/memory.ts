import { type FileStat, type Folder, overtaken, sameBytes } from './index';

/** A folder that lives in memory, for tests and the browser preview. */
export class MemoryFolder implements Folder {
  readonly label: string;
  private files = new Map<string, { bytes: Uint8Array; modifiedAt: number }>();
  private folders = new Set<string>(['']);
  private clock = 1;

  constructor(label = 'memory', files: Record<string, string> = {}) {
    this.label = label;
    for (const [path, text] of Object.entries(files)) {
      this.put(path, new TextEncoder().encode(text));
    }
  }

  private put(path: string, bytes: Uint8Array) {
    let folder = path;
    while (folder.includes('/')) {
      folder = folder.slice(0, folder.lastIndexOf('/'));
      this.folders.add(folder);
    }
    this.files.set(path, { bytes: bytes.slice(), modifiedAt: Date.now() + this.clock++ / 1000 });
  }

  /** Every file path, sorted. */
  paths(): string[] {
    return [...this.files.keys()].sort();
  }

  async stat(path: string): Promise<FileStat | null> {
    const file = this.files.get(path);
    if (file) {
      return { kind: 'file', size: file.bytes.length, modifiedAt: file.modifiedAt, isLink: false };
    }
    if (this.folders.has(path)) return { kind: 'folder', size: 0, modifiedAt: 0, isLink: false };
    return null;
  }

  async list(path: string) {
    const prefix = path === '' ? '' : `${path}/`;
    const found = new Map<string, 'file' | 'folder'>();
    for (const file of this.files.keys()) {
      if (!file.startsWith(prefix)) continue;
      const rest = file.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash === -1) found.set(rest, 'file');
      else found.set(rest.slice(0, slash), 'folder');
    }
    for (const folder of this.folders) {
      if (folder === '' || !folder.startsWith(prefix)) continue;
      const rest = folder.slice(prefix.length);
      if (rest !== '' && !rest.includes('/')) found.set(rest, 'folder');
    }
    return [...found].map(([name, kind]) => ({ name, kind, isLink: false }));
  }

  async read(path: string) {
    return this.files.get(path)?.bytes.slice() ?? null;
  }
  async write(path: string, bytes: Uint8Array, over?: Uint8Array | null) {
    if (over !== undefined && !sameBytes(this.files.get(path)?.bytes ?? null, over)) throw overtaken(path);
    this.put(path, bytes);
  }
  async append(path: string, bytes: Uint8Array) {
    const old = this.files.get(path)?.bytes ?? new Uint8Array();
    const next = new Uint8Array(old.length + bytes.length);
    next.set(old);
    next.set(bytes, old.length);
    this.put(path, next);
  }
  async makeFolder(path: string) {
    this.folders.add(path);
  }
  async removeEmpty(path: string) {
    if (path === '' || !this.folders.has(path) || (await this.list(path)).length > 0) return false;
    return this.folders.delete(path);
  }
  async move(from: string, to: string) {
    const file = this.files.get(from);
    if (file) {
      this.files.delete(from);
      this.put(to, file.bytes);
      return;
    }
    for (const [path, entry] of [...this.files]) {
      if (path.startsWith(`${from}/`)) {
        this.files.delete(path);
        this.put(to + path.slice(from.length), entry.bytes);
      }
    }
    for (const folder of [...this.folders]) {
      if (folder === from || folder.startsWith(`${from}/`)) {
        this.folders.delete(folder);
        this.folders.add(to + folder.slice(from.length));
      }
    }
  }
  async remove(path: string) {
    this.files.delete(path);
    for (const file of [...this.files.keys()]) {
      if (file.startsWith(`${path}/`)) this.files.delete(file);
    }
    for (const folder of [...this.folders]) {
      if (folder !== '' && (folder === path || folder.startsWith(`${path}/`))) {
        this.folders.delete(folder);
      }
    }
  }
}
