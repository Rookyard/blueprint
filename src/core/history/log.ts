/**
 * The timeline on disk: a line for everything that happened, each with a checksum, only ever added to.
 *
 * Every running copy of the app writes to a file of its own, so two of them can never mix up each
 * other's lines. Now and then, when only one copy is open, the files are folded into a fresh one
 * that says which ones it replaces. A line cut short by a crash is skipped; what's before it stands.
 */
import { newId } from '../../shared';
import { type Folder, toBytes } from '../platform';
import { each, encodeLines, readLines, toLine } from './codec';
import type { Event } from './journal';

interface Head {
  e: 'head';
  id: string;
  /** Files this one contains everything of, and up to where. */
  replaces: Record<string, number>;
}
interface Beat {
  at: number;
  cleaning: boolean;
}
/** A copy of the app that hasn't said anything for this long isn't running anymore. */
const SILENT = 3 * 60_000;
const BEAT = 60_000;

export class Log {
  private id = newId('w');
  private started = false;
  private torn = false;
  /** Lines the disk refused, in order. */
  private waiting: string[] = [];
  private files = new Map<string, number>();
  /** The latest time in everything that was there at the start. */
  private newest = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  damaged = 0;

  constructor(
    private folder: Folder,
    private base = 'timeline/v1',
    private now = () => Date.now(),
  ) {}

  private file = (id: string) => `${this.base}/log/${id}.log`;
  private beatFile = (id: string) => `${this.base}/open/${id}`;

  /** Says this copy is here, then reads everything there is, oldest first. */
  async open(): Promise<Event[]> {
    await this.beat(false).catch((error) => console.warn('[timeline]', error));
    this.timer = setInterval(() => void this.beat(false).catch(() => {}), BEAT);
    (this.timer as { unref?: () => void }).unref?.();
    // Another copy may be tidying up right now. It takes a moment at most.
    for (let i = 0; i < 25 && (await this.others()).some((b) => b.cleaning); i++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return this.read();
  }
  private async read(): Promise<Event[]> {
    const files: Array<{ id: string; size: number; head: Head | undefined; bytes: Uint8Array }> = [];
    const names = (await this.folder.list(`${this.base}/log`))
      .filter((f) => f.kind === 'file' && f.name.endsWith('.log'))
      .map((f) => f.name.slice(0, -4))
      .sort();
    for (const id of names) {
      const bytes = await this.folder.read(this.file(id));
      if (!bytes) continue;
      const end = bytes.indexOf(10);
      const head = readLines(bytes.subarray(0, end + 1)).values[0] as Head | undefined;
      files.push({ id, size: bytes.length, head: head?.e === 'head' ? head : undefined, bytes });
    }
    const skip = new Map<string, number>();
    for (const { head } of files) {
      for (const [id, size] of Object.entries(head?.replaces ?? {})) {
        skip.set(id, Math.max(skip.get(id) ?? 0, size));
      }
    }
    this.damaged = 0;
    this.files.clear();
    const folded: Event[] = [];
    const loose: Event[][] = [];
    for (const { id, size, head, bytes } of files) {
      this.files.set(id, size);
      const from = skip.get(id) ?? 0;
      if (from >= size) continue;
      const { values, damaged } = readLines(bytes.subarray(from));
      this.damaged += damaged;
      const events = values.filter((v): v is Event => (v as { e?: string }).e !== 'head');
      for (const { at } of events) this.newest = Math.max(this.newest, at);
      if (head && Object.keys(head.replaces).length > 0 && from === 0) folded.push(...events);
      else loose.push(events);
    }
    return [...folded, ...merge(loose)];
  }

  /** Adds lines. If the disk refuses they wait in memory, and `false` says so. */
  async add(...events: Event[]): Promise<boolean> {
    // Files are put together by time. A clock that was set back since the last start must not put
    // today's changes before yesterday's.
    const line = (event: Event) => toLine({ ...event, at: Math.max(event.at, this.newest + 1) });
    this.waiting.push(...events.map(line));
    try {
      await this.settle();
      return true;
    } catch (error) {
      console.warn('[timeline] keeping the latest moments in memory for now', error);
      return false;
    }
  }
  get isWaiting(): boolean {
    return this.waiting.length > 0;
  }
  /** Writes whatever is still waiting. Throws when the disk refuses. */
  async settle(): Promise<void> {
    if (this.waiting.length === 0) return;
    const count = this.waiting.length;
    let text = this.waiting.join('');
    if (!this.started) text = toLine({ e: 'head', id: this.id, replaces: {} } satisfies Head) + text;
    // The last try may have left half a line behind. Start on a new one.
    if (this.torn) text = `\n${text}`;
    this.torn = true;
    const bytes = toBytes(text);
    await this.folder.append(this.file(this.id), bytes);
    this.torn = false;
    this.started = true;
    this.waiting.splice(0, count);
    this.files.set(this.id, (this.files.get(this.id) ?? 0) + bytes.length);
  }

  private async beat(cleaning: boolean) {
    const beat: Beat = { at: this.now(), cleaning };
    await this.folder.write(this.beatFile(this.id), encodeLines([beat]));
  }
  private async others(): Promise<Beat[]> {
    const beats: Beat[] = [];
    const list = await this.folder.list(`${this.base}/open`);
    await each(list, 4, async ({ name }) => {
      if (name === this.id || name.startsWith('.')) return;
      const bytes = await this.folder.read(this.beatFile(name)).catch(() => null);
      const beat = bytes && (readLines(bytes).values[0] as Beat | undefined);
      if (beat && this.now() - beat.at < SILENT) beats.push(beat);
      else if (bytes) await this.folder.remove(this.beatFile(name)).catch(() => {});
    });
    return beats;
  }

  /** Runs tidying work only when no other copy of the app has this project open. */
  async alone(work: () => Promise<void>): Promise<boolean> {
    // Both sides say what they're doing first and look second, so at least one of them notices.
    try {
      await this.beat(true);
      if ((await this.others()).length > 0 || !(await this.knowsAll())) return false;
      await work();
      return true;
    } finally {
      await this.beat(false).catch(() => {});
    }
  }
  /** False when another copy came, wrote something this one never read, and left. */
  private async knowsAll(): Promise<boolean> {
    for (const { name } of await this.folder.list(`${this.base}/log`)) {
      if (!name.endsWith('.log')) continue;
      const id = name.slice(0, -4);
      const size = (await this.folder.stat(this.file(id)))?.size ?? 0;
      if (id !== this.id && size !== this.files.get(id)) return false;
      this.files.set(id, size);
    }
    return true;
  }
  get fileCount(): number {
    return this.files.size;
  }
  get bytes(): number {
    let total = 0;
    for (const size of this.files.values()) total += size;
    return total;
  }
  /** Writes a fresh log that replaces all the others. Only inside `alone`. */
  async rewrite(events: Event[]): Promise<void> {
    const old = new Map(this.files);
    const id = newId('w');
    const head: Head = { e: 'head', id, replaces: Object.fromEntries(old) };
    const bytes = encodeLines([head, ...events]);
    await this.folder.write(this.file(id), bytes);
    const back = await this.folder.read(this.file(id));
    if (!back || back.length !== bytes.length || readLines(back).damaged > 0) {
      await this.folder.remove(this.file(id));
      throw new Error('The fresh log could not be read back.');
    }
    const beat = this.beatFile(this.id);
    this.id = id;
    this.started = true;
    this.torn = false;
    this.files = new Map([[id, bytes.length]]);
    await this.beat(true);
    await this.folder.remove(beat);
    for (const name of old.keys()) await this.folder.remove(this.file(name));
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.settle().catch(() => {});
    await this.folder.remove(this.beatFile(this.id)).catch(() => {});
  }
}

/** Several copies wrote at the same time: put their lines in the order they happened. */
function merge(lists: Event[][]): Event[] {
  const [only] = lists;
  if (lists.length === 1 && only) return only;
  const all: Array<{ event: Event; at: number; list: number; index: number }> = [];
  for (const [list, events] of lists.entries()) {
    let at = 0;
    for (const [index, event] of events.entries()) {
      at = Math.max(at, event.at);
      all.push({ event, at, list, index });
    }
  }
  all.sort((a, b) => a.at - b.at || a.list - b.list || a.index - b.index);
  return all.map((x) => x.event);
}
