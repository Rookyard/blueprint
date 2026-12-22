/**
 * Every version of every file, kept once by its sha-256.
 *
 * Small changes are files of their own (`one/<sha>`). Big batches, such as a whole project on its
 * first day, are packed together (`packs/<id>.pack` with a list in `packs/<id>.idx`), which is much
 * faster to write and takes less room. Every file is written whole or not at all, and everything
 * read back is checked against its sha-256, so damage is noticed and never handed out as real.
 */
import { newId } from '../../shared';
import { type Folder, sha256 } from '../platform';
import { each, encodeLines, join, pack, readLines, unpack } from './codec';

interface Place {
  pack: string;
  at: number;
  size: number;
}
type PackList = Array<[key: string, at: number, size: number]>;

const PACK_SIZE = 2 * 1024 * 1024;
const isKey = (name: string) => /^[0-9a-f]{64}$/.test(name);

export class Contents {
  /** Where each content is. `null` is a file of its own. */
  private where = new Map<string, Place | null>();
  /** Couldn't be written yet, for example because the disk is full. Tried again with the next one. */
  private held = new Map<string, Uint8Array>();
  private sizes = new Map<string, number>();
  private lists = new Map<string, PackList>();
  private recent = new Map<string, Uint8Array>();
  private recentSize = 0;

  constructor(
    private folder: Folder,
    private base = 'timeline/v1/contents',
  ) {}

  async open(): Promise<void> {
    this.where.clear();
    this.lists.clear();
    this.sizes.clear();
    for (const { name, kind } of await this.folder.list(`${this.base}/one`)) {
      if (kind === 'file' && isKey(name)) this.where.set(name, null);
    }
    const packs = await this.folder.list(`${this.base}/packs`);
    const names = new Set(packs.map((p) => p.name));
    await each(
      packs.filter((p) => p.name.endsWith('.idx')),
      8,
      async ({ name }) => {
        const id = name.slice(0, -4);
        if (!names.has(`${id}.pack`)) return;
        const bytes = await this.folder.read(`${this.base}/packs/${name}`).catch(() => null);
        const list = bytes && (readLines(bytes).values[0] as PackList | undefined);
        if (list) this.enlist(id, list);
      },
    );
  }
  private enlist(id: string, list: PackList) {
    this.lists.set(id, list);
    for (const [key, at, size] of list) this.where.set(key, { pack: id, at, size });
  }

  has(key: string): boolean {
    return this.where.has(key) || this.held.has(key);
  }
  /** Safely on disk, as far as we know. */
  isSaved(key: string): boolean {
    return this.where.has(key);
  }

  get isHolding(): boolean {
    return this.held.size > 0;
  }
  /** Keeps contents. If the disk refuses, they stay in memory and are tried again later. */
  async keep(bytes: Uint8Array): Promise<string> {
    const key = await sha256(bytes);
    if (this.where.has(key)) return key;
    this.held.set(key, bytes);
    await this.settle().catch((error) =>
      console.warn('[timeline] keeping contents in memory for now', error),
    );
    return key;
  }
  /** Writes whatever is still only in memory. Throws when the disk refuses. */
  async settle(): Promise<void> {
    if (this.held.size > 12) {
      const list: PackList = [];
      let size = 0;
      for (const [key, bytes] of this.held) {
        list.push([key, size, bytes.length]);
        size += bytes.length;
      }
      await this.writePack(list, join([...this.held.values()], size));
    } else {
      for (const [key, bytes] of [...this.held]) await this.writeOne(key, bytes);
    }
  }
  private async writeOne(key: string, bytes: Uint8Array) {
    const packed = await pack(bytes);
    await this.folder.write(`${this.base}/one/${key}`, packed);
    this.sizes.set(key, packed.length);
    this.where.set(key, null);
    this.held.delete(key);
    this.remember(key, bytes);
  }

  /** For many contents at once. Nothing counts as saved until its pack is written. */
  packer() {
    let list: PackList = [];
    let chunks: Uint8Array[] = [];
    let size = 0;
    const pending = new Set<string>();
    const flush = async () => {
      if (list.length === 0) return;
      const now = { list, chunks, size };
      list = [];
      chunks = [];
      size = 0;
      try {
        await this.writePack(now.list, join(now.chunks, now.size));
      } catch (error) {
        console.warn('[timeline] keeping contents in memory for now', error);
        for (const [i, [key]] of now.list.entries()) this.held.set(key, now.chunks[i] as Uint8Array);
      }
    };
    return {
      add: async (key: string, bytes: Uint8Array) => {
        if (this.where.has(key) || pending.has(key)) return;
        pending.add(key);
        list.push([key, size, bytes.length]);
        chunks.push(bytes);
        size += bytes.length;
        if (size >= PACK_SIZE) await flush();
      },
      finish: flush,
    };
  }
  private async writePack(list: PackList, raw: Uint8Array) {
    const id = newId('p');
    const packed = await pack(raw);
    // The list goes last: a pack without a list is a write that never finished.
    await this.folder.write(`${this.base}/packs/${id}.pack`, packed);
    await this.folder.write(`${this.base}/packs/${id}.idx`, encodeLines([list]));
    this.sizes.set(id, packed.length);
    this.enlist(id, list);
    for (const [key] of list) this.held.delete(key);
  }

  /** Null when it was never kept, was cleaned up, or is damaged. */
  async read(key: string): Promise<Uint8Array | null> {
    const near = this.held.get(key) ?? this.recent.get(key);
    if (near) return near;
    // A second look: cleaning up may have moved it into another pack a moment ago.
    for (let look = 0; look < 2; look++) {
      const place = this.where.get(key);
      if (place === undefined) return null;
      let bytes: Uint8Array | null;
      try {
        bytes = await this.readAt(key, place);
      } catch {
        // Locked for a moment, for example by a virus scanner. That's not damage.
        await new Promise((resolve) => setTimeout(resolve, 20));
        bytes = await this.readAt(key, place).catch(() => null);
        if (!bytes) return null;
      }
      if (bytes && (await sha256(bytes)) === key) {
        this.remember(key, bytes);
        return bytes;
      }
      if (this.where.get(key) === place) {
        // Damaged. Forget it, so the same contents are written again next time they're seen.
        console.warn('[timeline] a saved copy is damaged', key.slice(0, 12));
        this.where.delete(key);
        return null;
      }
    }
    return null;
  }
  private async readAt(key: string, place: Place | null): Promise<Uint8Array | null> {
    if (!place) {
      const packed = await this.folder.read(`${this.base}/one/${key}`);
      return packed && (await unpack(packed).catch(() => null));
    }
    const id = `pack:${place.pack}`;
    let raw = this.recent.get(id) ?? null;
    if (!raw) {
      const packed = await this.folder.read(`${this.base}/packs/${place.pack}.pack`);
      raw = packed && (await unpack(packed).catch(() => null));
      if (!raw) return null;
      this.remember(id, raw);
    }
    return raw.slice(place.at, place.at + place.size);
  }
  private remember(key: string, bytes: Uint8Array) {
    if (bytes.length > PACK_SIZE * 3) return;
    const old = this.recent.get(key);
    if (old) this.recentSize -= old.length;
    this.recent.delete(key);
    this.recent.set(key, bytes);
    this.recentSize += bytes.length;
    for (const [first, value] of this.recent) {
      if (this.recentSize <= PACK_SIZE * 12) break;
      this.recent.delete(first);
      this.recentSize -= value.length;
    }
  }

  /** Makes sure a content is on disk and readable right now. Used before anything is overwritten. */
  async secure(key: string, bytes: Uint8Array): Promise<void> {
    this.forgetRecent(key);
    if (this.where.has(key) && (await this.read(key))) return;
    this.where.delete(key);
    await this.writeOne(key, bytes);
  }
  /** Drops the copy in memory, so the next read comes from the disk. */
  private forgetRecent(key: string) {
    const old = this.recent.get(key);
    if (old) this.recentSize -= old.length;
    this.recent.delete(key);
  }

  get looseCount(): number {
    let count = 0;
    for (const place of this.where.values()) if (place === null) count++;
    return count;
  }
  /** Finds out what each file takes on disk. */
  private async measure() {
    const missing = [...this.where].filter(([key, place]) => place === null && !this.sizes.has(key));
    await each(missing, 16, async ([key]) => {
      this.sizes.set(key, (await this.folder.stat(`${this.base}/one/${key}`))?.size ?? 0);
    });
    const packs = [...this.lists.keys()].filter((id) => !this.sizes.has(id));
    await each(packs, 16, async (id) => {
      this.sizes.set(id, (await this.folder.stat(`${this.base}/packs/${id}.pack`))?.size ?? 0);
    });
  }
  async bytes(): Promise<number> {
    await this.measure();
    let total = 0;
    for (const [key, place] of this.where) if (!place) total += this.sizes.get(key) ?? 0;
    for (const id of this.lists.keys()) total += this.sizes.get(id) ?? 0;
    return total;
  }
  /** What a set of contents would take if everything else was gone. Call `bytes()` first. */
  bytesOf(keys: Iterable<string>): number {
    const ratio = new Map<string, number>();
    for (const [id, list] of this.lists) {
      const raw = list.reduce((n, [, , size]) => n + size, 0);
      ratio.set(id, raw ? (this.sizes.get(id) ?? 0) / raw : 0);
    }
    let total = 0;
    for (const key of keys) {
      const place = this.where.get(key);
      if (place === null) total += this.sizes.get(key) ?? 0;
      else if (place) total += place.size * (ratio.get(place.pack) ?? 1);
    }
    return total;
  }

  /** Deletes everything that isn't needed. Contents that move are written to their new place first. */
  async keepOnly(needed: Set<string>): Promise<void> {
    const packer = this.packer();
    const leaving: string[] = [];
    const oneFiles = [...this.where].filter(([, place]) => place === null).map(([key]) => key);
    const fold = oneFiles.filter((key) => needed.has(key)).length > 400;
    for (const key of oneFiles) {
      if (needed.has(key) && !fold) continue;
      if (needed.has(key)) {
        const bytes = await this.read(key);
        if (!bytes) continue;
        this.held.set(key, bytes);
        this.where.delete(key);
        await packer.add(key, bytes);
      } else {
        this.where.delete(key);
      }
      leaving.push(`${this.base}/one/${key}`);
      this.sizes.delete(key);
    }
    for (const [id, list] of [...this.lists]) {
      const alive = list.filter(([key]) => needed.has(key) && this.where.get(key)?.pack === id);
      const size = (l: PackList) => l.reduce((n, [, , s]) => n + s, 0);
      if (alive.length > 0 && size(alive) * 2 >= size(list)) continue;
      const moving: Array<[string, Uint8Array]> = [];
      for (const [key] of alive) {
        const bytes = await this.read(key);
        if (bytes) moving.push([key, bytes]);
      }
      for (const [key] of list) if (this.where.get(key)?.pack === id) this.where.delete(key);
      for (const [key, bytes] of moving) {
        this.held.set(key, bytes);
        await packer.add(key, bytes);
      }
      leaving.push(`${this.base}/packs/${id}.idx`, `${this.base}/packs/${id}.pack`);
      this.lists.delete(id);
      this.sizes.delete(id);
    }
    await packer.finish();
    // The disk refused the new packs, so the old files have to stay.
    if (this.held.size > 0) return this.open();
    for (const path of leaving) await this.folder.remove(path);
    // Leftovers of writes that never finished.
    for (const { name } of await this.folder.list(`${this.base}/one`)) {
      if (!isKey(name)) await this.folder.remove(`${this.base}/one/${name}`);
    }
    for (const { name } of await this.folder.list(`${this.base}/packs`)) {
      if (name.endsWith('.pack') && !this.lists.has(name.slice(0, -5))) {
        await this.folder.remove(`${this.base}/packs/${name}`);
      }
    }
  }
}
