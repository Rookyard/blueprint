/** The notes file: how it's written, read, repaired and merged. Pure functions, no disk. */
import { z } from 'zod';
import type { Note } from '../../shared';

const actor = z.union([
  z.object({ kind: z.literal('you') }),
  z.object({
    kind: z.literal('agent'),
    agentId: z.string(),
    sessionId: z.string(),
    name: z.string(),
  }),
  z.object({ kind: z.literal('outside') }),
  z.object({ kind: z.literal('app') }),
]);
const print = {
  hash: z.string(),
  shape: z.string().optional(),
  sample: z.string().optional(),
};
const code = z.object({
  written: z.object(print),
  seen: z.object({
    ...print,
    name: z.string(),
    kind: z.enum(['function', 'component', 'hook', 'method', 'class', 'type', 'value', 'style', 'file']),
    line: z.number(),
    lines: z.number(),
  }),
});
const file = z.object({ written: z.string(), seen: z.string(), inside: z.array(z.string()) });
export type FileAnchor = z.infer<typeof file>;

/** `loose` keeps what a newer version of the app may have added. */
const stored = z.looseObject({
  id: z.string().min(1),
  path: z.string().min(1),
  symbolId: z.string().nullable().default(null),
  symbolName: z.string().nullable().default(null),
  kind: z.enum(['why', 'how', 'careful', 'todo']).catch('why'),
  title: z.string(),
  body: z.string().default(''),
  author: actor.catch({ kind: 'outside' }),
  createdAt: z.string(),
  updatedAt: z.string(),
  momentId: z.string().optional(),
  done: z.boolean().default(false),
  replies: z
    .array(z.object({ id: z.string(), body: z.string(), author: actor, at: z.string() }))
    .optional()
    .catch(undefined),
  /** Goes up with every change of any kind. The higher one wins when two copies meet. */
  stamp: z.number().default(0),
  code: code.optional().catch(undefined),
  file: file.optional().catch(undefined),
});
/** A note as it's kept: what the app shows, plus what helps to find the code again. */
export type StoredNote = Omit<Note, 'state'> & z.infer<typeof stored>;
/** Remembers that a note was removed, so an old copy of the file can't bring it back. */
interface Gone {
  id: string;
  at: number;
}
export interface Book {
  notes: Map<string, StoredNote>;
  gone: Map<string, number>;
  /** Entries this version can't read. Kept and written back as they were. */
  unknown: unknown[];
}
export const emptyBook = (): Book => ({ notes: new Map(), gone: new Map(), unknown: [] });

const KEEP_GONE = 120 * 24 * 60 * 60 * 1000;

export function writeBook(book: Book, now = Date.now()): string {
  const notes = [...book.notes.values()].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
  const removed: Gone[] = [...book.gone]
    .filter(([, at]) => now - at < KEEP_GONE)
    .map(([id, at]) => ({ id, at }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return `${JSON.stringify({ version: 1, notes: [...notes, ...book.unknown], removed }, null, 2)}\n`;
}

export interface Reading {
  book: Book;
  /** `repaired`: something was wrong, and this is everything that could be saved from it. */
  health: 'good' | 'repaired' | 'damaged';
}
export function readBook(text: string): Reading {
  const whole = parse(text);
  if (whole) return { book: fill(whole.notes, whole.removed), health: 'good' };

  // Two people changed the notes and git left both versions in the file: keep both.
  const sides = conflictSides(text);
  if (sides) {
    const [ours, theirs] = sides.map(parse);
    if (ours && theirs) {
      const book = fill(ours.notes, ours.removed);
      mergeInto(book, fill(theirs.notes, theirs.removed));
      return { book, health: 'repaired' };
    }
  }
  const pieces = looseObjects(text);
  const book = fill(pieces, []);
  book.unknown = [];
  return { book, health: book.notes.size > 0 ? 'repaired' : 'damaged' };
}

function parse(text: string): { notes: unknown[]; removed: unknown[] } | null {
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, '')) as { notes?: unknown; removed?: unknown } | null;
    if (!raw || !Array.isArray(raw.notes)) return null;
    return { notes: raw.notes, removed: Array.isArray(raw.removed) ? raw.removed : [] };
  } catch {
    return null;
  }
}
function fill(notes: unknown[], removed: unknown[]): Book {
  const book = emptyBook();
  for (const raw of notes) {
    const result = stored.safeParse(raw);
    if (!result.success) {
      book.unknown.push(raw);
      continue;
    }
    const note = result.data as StoredNote;
    const other = book.notes.get(note.id);
    if (!other || other.stamp < note.stamp) book.notes.set(note.id, note);
  }
  for (const raw of removed) {
    const entry = z.object({ id: z.string(), at: z.number() }).safeParse(raw);
    if (entry.success) book.gone.set(entry.data.id, entry.data.at);
  }
  return book;
}

function conflictSides(text: string): [string, string] | null {
  if (!/^<{7}( |$)/m.test(text) || !/^>{7}( |$)/m.test(text)) return null;
  const out: [string[], string[]] = [[], []];
  let side: 'both' | 'ours' | 'base' | 'theirs' = 'both';
  for (const line of text.split(/\r?\n/)) {
    if (/^<{7}( |$)/.test(line)) side = 'ours';
    else if (/^\|{7}( |$)/.test(line) && side === 'ours') side = 'base';
    else if (/^={7}$/.test(line) && side !== 'both') side = 'theirs';
    else if (/^>{7}( |$)/.test(line)) side = 'both';
    else {
      if (side === 'both' || side === 'ours') out[0].push(line);
      if (side === 'both' || side === 'theirs') out[1].push(line);
    }
  }
  return [out[0].join('\n'), out[1].join('\n')];
}

/** Complete `{ "id": ... }` objects inside a text that isn't valid as a whole. */
function looseObjects(text: string): unknown[] {
  const found: unknown[] = [];
  const open: number[] = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"' || c === '\n') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') open.push(i);
    else if (c === '}') {
      const start = open.pop();
      if (start === undefined) continue;
      try {
        const value = JSON.parse(text.slice(start, i + 1)) as Record<string, unknown>;
        if (typeof value.id === 'string' && typeof value.title === 'string') found.push(value);
      } catch {
        // Part of the damage. Smaller or later pieces may still be whole.
      }
    }
  }
  return found;
}

/** Both sides have to pick the same one, also when two changes carry the same time. */
const isLater = (a: StoredNote, b: StoredNote) =>
  a.stamp > b.stamp || (a.stamp === b.stamp && JSON.stringify(a) > JSON.stringify(b));

export interface MergeResult {
  changed: string[];
  removed: string[];
}
/**
 * Brings what another writer has into ours. For each note the later change wins. A removal wins
 * over every change made before it. Merging twice, or in any order, gives the same result.
 */
export function mergeInto(ours: Book, theirs: Book): MergeResult {
  const result: MergeResult = { changed: [], removed: [] };
  for (const [id, at] of theirs.gone) ours.gone.set(id, Math.max(at, ours.gone.get(id) ?? 0));
  for (const [id, note] of theirs.notes) {
    const mine = ours.notes.get(id);
    if (!mine || isLater(note, mine)) {
      ours.notes.set(id, note);
      result.changed.push(id);
    }
  }
  for (const [id, at] of ours.gone) {
    const note = ours.notes.get(id);
    if (!note) continue;
    if (note.stamp <= at) {
      ours.notes.delete(id);
      result.removed.push(id);
    } else ours.gone.delete(id);
  }
  result.changed = result.changed.filter((id) => ours.notes.has(id));
  const known = new Set(ours.unknown.map((u) => JSON.stringify(u)));
  for (const raw of theirs.unknown) if (!known.has(JSON.stringify(raw))) ours.unknown.push(raw);
  return result;
}
