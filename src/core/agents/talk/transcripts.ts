/**
 * Conversations on disk, in the project's data folder:
 *   chats/index.json       every conversation's title, agent and times
 *   chats/<id>.jsonl       one line per entry, newest version last
 *   chats/<id>/<item>.txt  long outputs in full
 * A half-written or damaged line is skipped. Nothing before it is lost.
 */
import type { AgentSession, ChatItem } from '../../../shared';
import { type Folder, sha256, toBytes, toText } from '../../platform';

type Line =
  | { session: AgentSession; resume?: string }
  | { item: ChatItem }
  /** A file's text, kept once and pointed to by its hash. */
  | { text: [hash: string, text: string] };

export interface SavedSession {
  session: AgentSession;
  resume?: string;
}
const POINTER = '\u0000sha:';

export class Transcripts {
  private queue: Promise<unknown> = Promise.resolve();
  private index = new Map<string, SavedSession>();
  /** Texts each log already holds. */
  private known = new Map<string, Set<string>>();
  private indexTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private data: Folder) {}

  private log = (id: string) => `chats/${id}.jsonl`;
  private later<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch((error) => console.error('[chats]', error));
    return next;
  }
  /** Everything asked for so far is on disk. */
  async settled() {
    if (this.indexTimer) {
      clearTimeout(this.indexTimer);
      this.indexTimer = null;
      this.writeIndex();
    }
    await this.queue;
  }

  async list(): Promise<SavedSession[]> {
    const bytes = await this.data.read('chats/index.json');
    let saved: SavedSession[] | null = null;
    try {
      const raw: unknown = bytes ? JSON.parse(toText(bytes)) : null;
      if (Array.isArray(raw)) saved = raw.filter((s) => typeof s?.session?.id === 'string');
    } catch {
      // Damaged: read it back from the logs below.
    }
    const listed = new Set(saved?.map((s) => s.session.id));
    for (const file of await this.data.list('chats')) {
      if (file.kind !== 'file' || !file.name.endsWith('.jsonl')) continue;
      if (saved && listed.has(file.name.slice(0, -6))) continue;
      const lines = await this.lines(file.name.slice(0, -6));
      const last = lines.filter((l) => 'session' in l).at(-1);
      if (last && 'session' in last) saved = [...(saved ?? []), last];
    }
    for (const entry of saved ?? []) this.index.set(entry.session.id, entry);
    return [...this.index.values()];
  }

  private async lines(id: string): Promise<Line[]> {
    const bytes = await this.data.read(this.log(id));
    if (!bytes) return [];
    const found: Line[] = [];
    for (const row of toText(bytes).split('\n')) {
      if (!row) continue;
      try {
        found.push(JSON.parse(row) as Line);
      } catch {
        // Cut off by a crash or damaged. The rest is still good.
      }
    }
    return found;
  }

  async read(id: string): Promise<ChatItem[]> {
    await this.queue;
    const texts = new Map<string, string>();
    const items = new Map<string, ChatItem>();
    for (const line of await this.lines(id)) {
      if ('text' in line && Array.isArray(line.text)) texts.set(line.text[0], line.text[1]);
      else if ('item' in line && typeof line.item?.id === 'string') items.set(line.item.id, line.item);
    }
    this.known.set(id, new Set(texts.keys()));
    const full = (value: string | null) =>
      value?.startsWith(POINTER) ? (texts.get(value.slice(POINTER.length)) ?? '') : value;
    return [...items.values()].map((item) =>
      item.type === 'tool'
        ? {
            ...item,
            edits: item.edits.map((e) => ({ ...e, before: full(e.before), after: full(e.after) ?? '' })),
          }
        : item,
    );
  }

  save(id: string, item: ChatItem) {
    void this.later(async () => {
      const lines: Line[] = [];
      let kept = item;
      if (item.type === 'tool' && item.edits.length > 0) {
        const known = this.known.get(id) ?? new Set<string>();
        this.known.set(id, known);
        const point = async (text: string | null) => {
          if (text === null || text.length < 200) return text;
          const hash = await sha256(toBytes(text));
          if (!known.has(hash)) {
            known.add(hash);
            lines.push({ text: [hash, text] });
          }
          return POINTER + hash;
        };
        const edits = [];
        for (const e of item.edits) {
          edits.push({ ...e, before: await point(e.before), after: (await point(e.after)) ?? '' });
        }
        kept = { ...item, edits };
      }
      lines.push({ item: kept });
      await this.append(id, lines);
    }).catch(() => {});
  }
  private append(id: string, lines: Line[]) {
    // Starts on a fresh line, so a line cut off by a crash can't swallow this one.
    return this.data.append(this.log(id), toBytes(lines.map((l) => `\n${JSON.stringify(l)}`).join('')));
  }

  saveSession(session: AgentSession, resume?: string) {
    const isNew = !this.index.has(session.id);
    this.index.set(session.id, { session, resume });
    if (isNew) void this.later(() => this.append(session.id, [{ session, resume }])).catch(() => {});
    this.indexTimer ??= setTimeout(() => {
      this.indexTimer = null;
      this.writeIndex();
    }, 400);
  }
  private writeIndex() {
    const all = [...this.index.values()];
    void this.later(() => this.data.write('chats/index.json', toBytes(JSON.stringify(all)))).catch(() => {});
  }

  saveOutput(id: string, itemId: string, text: string) {
    void this.later(() => this.data.write(`chats/${id}/${itemId}.txt`, toBytes(text))).catch(() => {});
  }
  async readOutput(id: string, itemId: string): Promise<string | null> {
    await this.queue;
    const bytes = await this.data.read(`chats/${id}/${itemId}.txt`);
    return bytes ? toText(bytes) : null;
  }

  async remove(id: string) {
    this.index.delete(id);
    this.known.delete(id);
    this.writeIndex();
    await this.later(async () => {
      await this.data.remove(this.log(id));
      await this.data.remove(`chats/${id}`);
    });
  }
}

/** The person's standing yeses, one file per project. */
export interface SavedAllowance {
  id: string;
  agentId: string;
  key: string;
  label: string;
  at: string;
}
export class Allowances {
  private list: SavedAllowance[] | null = null;
  constructor(private data: Folder) {}

  async all(): Promise<SavedAllowance[]> {
    if (this.list) return this.list;
    const bytes = await this.data.read('chats/allowed.json');
    let saved: SavedAllowance[] = [];
    try {
      const raw: unknown = bytes ? JSON.parse(toText(bytes)) : [];
      if (Array.isArray(raw)) saved = raw.filter((a) => typeof a?.key === 'string');
    } catch {
      // Damaged: ask again rather than guess what was allowed.
    }
    this.list ??= saved;
    return this.list;
  }
  async has(agentId: string, key: string) {
    return (await this.all()).some((a) => a.agentId === agentId && a.key === key);
  }
  async change(edit: (list: SavedAllowance[]) => SavedAllowance[]) {
    this.list = edit(await this.all());
    await this.data.write('chats/allowed.json', toBytes(JSON.stringify(this.list)));
  }
}
