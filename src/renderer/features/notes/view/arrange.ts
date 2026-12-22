/** Which notes the Notes view shows, and in what order. No React in here. */
import type { Actor, Note, NoteKind, ProjectGraph, ProjectPath } from '../../../../shared';
import { baseName, folderOf, nameOfSymbol } from '../../../../shared';

export type Arrange = 'file' | 'newest' | 'writer';
export interface NoteFilter {
  text: string;
  /** From `writerKey`. */
  writer: string | null;
  kind: NoteKind | null;
  state: 'older' | 'lost' | null;
}
export const noFilter: NoteFilter = { text: '', writer: null, kind: null, state: null };
export const isFiltered = (f: NoteFilter): boolean =>
  f.text.trim() !== '' || f.writer !== null || f.kind !== null || f.state !== null;

/** All sessions of one agent count as one writer. */
export const writerKey = (author: Actor): string =>
  author.kind === 'agent' ? `agent ${author.agentId}` : author.kind;

export function matches(note: Note, filter: NoteFilter, writerName: string): boolean {
  if (filter.writer && writerKey(note.author) !== filter.writer) return false;
  if (filter.kind && note.kind !== filter.kind) return false;
  if (filter.state && note.state !== filter.state) return false;
  const words = filter.text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const replies = (note.replies ?? []).map((r) => r.body).join('\n');
  const all =
    `${note.title}\n${note.body}\n${replies}\n${note.symbolId ?? note.path}\n${writerName}`.toLowerCase();
  return words.every((word) => all.includes(word));
}

/** Notes about one thing, under each other. */
export interface Row {
  key: string;
  /** A function's id, or null for the file itself. */
  symbolId: string | null;
  path: ProjectPath;
  notes: Note[];
}
export interface Section {
  key: string;
  heading:
    | { kind: 'file'; path: ProjectPath }
    | { kind: 'day'; date: Date }
    | { kind: 'writer'; author: Actor };
  count: number;
  rows: Row[];
}

const newest = (a: Note, b: Note) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
function group<T>(list: T[], key: (item: T) => string): Map<string, T[]> {
  const found = new Map<string, T[]>();
  for (const item of list) {
    const k = key(item);
    const there = found.get(k);
    if (there) there.push(item);
    else found.set(k, [item]);
  }
  return found;
}
/** Neighbours about the same thing share one row, so the name isn't said twice. */
function rowsInOrder(notes: Note[]): Row[] {
  const rows: Row[] = [];
  for (const note of notes) {
    const last = rows.at(-1);
    if (last && last.path === note.path && last.symbolId === note.symbolId) last.notes.push(note);
    else rows.push({ key: note.id, symbolId: note.symbolId, path: note.path, notes: [note] });
  }
  return rows;
}

export function arrange(notes: Note[], by: Arrange, graph: ProjectGraph): Section[] {
  const sorted = [...notes].sort(newest);
  if (by === 'newest') {
    return [...group(sorted, (n) => new Date(n.createdAt).toDateString())].map(([key, list]) => ({
      key,
      heading: { kind: 'day', date: new Date(list[0]?.createdAt ?? 0) },
      count: list.length,
      rows: rowsInOrder(list),
    }));
  }
  if (by === 'writer') {
    return [...group(sorted, (n) => writerKey(n.author))]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([key, list]) => ({
        key,
        heading: { kind: 'writer', author: list[0]?.author ?? { kind: 'you' } },
        count: list.length,
        rows: rowsInOrder(list),
      }));
  }
  const line = (id: string | null) => (id ? (graph.symbols[id]?.range.start.line ?? 1e9) : -1);
  return [...group(sorted, (n) => n.path)]
    .sort(([a], [b]) => folderOf(a).localeCompare(folderOf(b)) || baseName(a).localeCompare(baseName(b)))
    .map(([path, list]) => ({
      key: path,
      heading: { kind: 'file', path },
      count: list.length,
      // In the order of the file: about the file first, then from top to bottom, then what's lost.
      rows: [...group(list, (n) => n.symbolId ?? '')]
        .map(([id, some]) => ({ key: id || path, symbolId: id || null, path, notes: some }))
        .sort(
          (a, b) =>
            line(a.symbolId) - line(b.symbolId) ||
            nameOfSymbol(a.symbolId ?? '').localeCompare(nameOfSymbol(b.symbolId ?? '')),
        ),
    }));
}

/** Everything under each other, one line for each heading and each note, so long lists stay quick. */
export type Line =
  | { kind: 'heading'; key: string; section: Section }
  | { kind: 'note'; key: string; note: Note; row: Row; first: boolean; last: boolean };
export const linesOf = (sections: Section[]): Line[] =>
  sections.flatMap((section) => [
    { kind: 'heading' as const, key: `heading ${section.key}`, section },
    ...section.rows.flatMap((row) =>
      row.notes.map((note, i) => ({
        kind: 'note' as const,
        key: note.id,
        note,
        row,
        first: i === 0,
        last: i === row.notes.length - 1,
      })),
    ),
  ]);

const day = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const dayAndYear = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
export function sayDay(date: Date, now = new Date()): string {
  if (date.toDateString() === now.toDateString()) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return (date.getFullYear() === now.getFullYear() ? day : dayAndYear).format(date);
}
