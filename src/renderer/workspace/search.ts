/** Finding files, functions and commands by a few letters. Pure, so its speed can be tested. */
import fuzzysort from 'fuzzysort';
import {
  baseName,
  folderOf,
  type ProjectPath,
  type SymbolId,
  type SymbolKind,
  type SymbolNode,
} from '../../shared';
import type { Command } from './registry';

export type Found =
  | { kind: 'file'; id: string; path: ProjectPath; name: Marked; folder: Marked }
  | { kind: 'symbol'; id: string; symbolId: SymbolId; type: SymbolKind; name: Marked; folder: Marked };
/** Text with the letters that matched, as positions. */
export interface Marked {
  text: string;
  hits: readonly number[];
}

interface Entry {
  name: string;
  path: ProjectPath;
  symbol?: Pick<SymbolNode, 'id' | 'kind'>;
}
const NONE: readonly number[] = [];
const plain = (text: string): Marked => ({ text, hits: NONE });

export interface Index {
  search(query: string, recent: ProjectPath[], limit?: number): Found[];
}
/** Getting 20,000 files ready takes a moment, so it's done once per list and not per letter. */
export function indexOf(paths: ProjectPath[], symbols: Iterable<SymbolNode>): Index {
  const entries: Entry[] = paths.map((path) => ({ name: baseName(path), path }));
  for (const s of symbols) {
    if (s.kind !== 'file') entries.push({ name: s.name, path: s.path, symbol: { id: s.id, kind: s.kind } });
  }
  const ready = fuzzysort.snapshot(entries, { keys: ['name', 'path'] });
  return {
    search(query, recent, limit = 60) {
      const text = query.trim().replaceAll('\\', '/');
      if (!text) return [];
      const lately = new Map(recent.slice(0, 20).map((path, index) => [path, 0.12 - index * 0.004]));
      const wantsPath = text.includes('/');
      const results = fuzzysort.go(text, ready, {
        limit,
        threshold: 0.3,
        scoreFn: (r) => {
          const { obj } = r;
          const byName = r[0]?.score ?? 0;
          // A path match says less, unless someone typed a path. Functions only match by name.
          const byPath = obj.symbol ? 0 : (r[1]?.score ?? 0) * (wantsPath ? 1.1 : 0.8);
          const score = Math.max(byName, byPath);
          if (score === 0) return 0;
          const bonus = lately.get(obj.path) ?? 0;
          return score + (obj.symbol ? bonus / 3 - 0.01 : bonus);
        },
      });
      return results.map((r): Found => {
        const { obj } = r;
        const byName = r[0]?.score ? r[0].indexes : null;
        const start = obj.path.length - baseName(obj.path).length;
        const inPath = !byName && r[1]?.score ? r[1].indexes : NONE;
        const name = {
          text: obj.name,
          hits: byName ?? inPath.filter((i) => i >= start).map((i) => i - start),
        };
        if (obj.symbol) {
          const { id, kind } = obj.symbol;
          return { kind: 'symbol', id, symbolId: id, type: kind, name, folder: plain(obj.path) };
        }
        const folder = { text: folderOf(obj.path), hits: inPath.filter((i) => i < start - 1) };
        return { kind: 'file', id: `file:${obj.path}`, path: obj.path, name, folder };
      });
    },
  };
}
export const fileRow = (path: ProjectPath): Found => ({
  kind: 'file',
  id: `file:${path}`,
  path,
  name: plain(baseName(path)),
  folder: plain(folderOf(path)),
});

/** What someone typed, taken apart: what to look for, where, and on which line. */
export type Asked =
  | { mode: 'anything'; text: string; line: number | null }
  | { mode: 'command'; text: string }
  | { mode: 'inFile'; text: string }
  | { mode: 'line'; line: number | null; column: number };
export function readQuery(query: string): Asked {
  const first = query.trimStart();
  if (first.startsWith('>')) return { mode: 'command', text: first.slice(1).trim() };
  if (first.startsWith('@')) return { mode: 'inFile', text: first.slice(1).trim() };
  if (first.startsWith(':')) {
    const [line, column] = first
      .slice(1)
      .split(/[:,]/)
      .map((n) => Number.parseInt(n, 10));
    return { mode: 'line', line: line && line > 0 ? line : null, column: Math.max(0, (column || 1) - 1) };
  }
  // `steep.ts:12`, as error messages write it.
  const place = /^(.*?\S):(\d+)(?::\d+)?$/.exec(first.trim());
  if (place?.[1]) return { mode: 'anything', text: place[1], line: Number(place[2]) || null };
  return { mode: 'anything', text: first.trim(), line: null };
}

export interface FoundCommand {
  command: Command;
  title: Marked;
}
export function searchCommands(text: string, commands: Command[], recent: string[]): FoundCommand[] {
  if (!text) return commands.map((command) => ({ command, title: plain(command.title) }));
  return fuzzysort
    .go(text, commands, {
      keys: ['title', 'group'],
      threshold: 0.25,
      limit: 60,
      scoreFn: (r) => {
        const score = Math.max(r[0]?.score ?? 0, (r[1]?.score ?? 0) * 0.6);
        return score === 0 ? 0 : score + (recent.includes(r.obj.id) ? 0.1 : 0);
      },
    })
    .map((r) => ({ command: r.obj, title: { text: r.obj.title, hits: r[0]?.score ? r[0].indexes : NONE } }));
}
export function searchSymbols(
  text: string,
  symbols: SymbolNode[],
): Array<{ symbol: SymbolNode; name: Marked }> {
  if (!text) return symbols.map((symbol) => ({ symbol, name: plain(symbol.name) }));
  return fuzzysort
    .go(text, symbols, { key: 'name', threshold: 0.2, limit: 200 })
    .map((r) => ({ symbol: r.obj, name: { text: r.obj.name, hits: r.indexes } }));
}
