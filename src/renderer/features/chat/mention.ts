/** Finding files and functions while the person types "@". */
import fuzzysort from 'fuzzysort';
import type { ProjectGraph } from '../../../shared';
import { baseName, folderOf } from '../../../shared';
import type { Attachment } from './store';

export interface Candidate {
  attachment: Attachment;
  name: string;
  /** Where it is: a folder, or the file a function lives in. */
  place: string;
  kind: 'file' | 'symbol';
}
/** The word after an "@" that the cursor is in. Null when it isn't in one. */
export function mentionAt(text: string, cursor: number): { start: number; query: string } | null {
  const before = text.slice(0, cursor);
  const at = before.lastIndexOf('@');
  if (at === -1 || (at > 0 && !/[\s([{"'`]/.test(before[at - 1] ?? ''))) return null;
  const query = before.slice(at + 1);
  return /[\s@]/.test(query) || query.length > 60 ? null : { start: at, query };
}

export function candidates(files: string[], graph: ProjectGraph): Candidate[] {
  const symbols = Object.values(graph.symbols)
    .filter((s) => s.kind !== 'file' && s.kind !== 'type')
    .map(
      (s): Candidate => ({
        attachment: { kind: 'symbol', symbolId: s.id },
        name: s.name,
        place: s.path,
        kind: 'symbol',
      }),
    );
  return [
    ...files.map(
      (path): Candidate => ({
        attachment: { kind: 'file', path },
        name: baseName(path),
        place: folderOf(path),
        kind: 'file',
      }),
    ),
    ...symbols,
  ];
}
export function findCandidates(
  all: Candidate[],
  query: string,
  recent: string[] = [],
  limit = 8,
): Candidate[] {
  if (!query) {
    const near = recent.flatMap((path) => all.filter((c) => c.kind === 'file' && idOf(c) === path));
    return [...near, ...all.filter((c) => !near.includes(c))].slice(0, limit);
  }
  return fuzzysort
    .go(query, all, {
      keys: ['name', (c) => `${c.place}/${c.name}`],
      limit,
      threshold: 0.2,
      scoreFn: (r) => Math.max(r[0]?.score ?? 0, (r[1]?.score ?? 0) * 0.8),
    })
    .map((r) => r.obj);
}
const idOf = (c: Candidate) => (c.attachment.kind === 'file' ? c.attachment.path : '');
/** Puts the picked name where the "@word" was, so the sentence still reads well. */
export function insertMention(text: string, start: number, cursor: number, name: string) {
  const after = text.slice(cursor);
  const space = after.startsWith(' ') || after.startsWith('\n') ? '' : ' ';
  return { text: `${text.slice(0, start)}${name}${space}${after}`, cursor: start + name.length + 1 };
}

/** Paths in what was dropped: a JSON list, as the file organizer gives, or one per line. */
export function droppedPaths(data: string): string[] {
  let list: unknown = null;
  try {
    list = JSON.parse(data);
  } catch {
    // Plain text.
  }
  const names = Array.isArray(list) ? list.filter((p) => typeof p === 'string') : data.split('\n');
  return names.map((name) => name.trim().replace(/\\/g, '/')).filter(Boolean);
}
