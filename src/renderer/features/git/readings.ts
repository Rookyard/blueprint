/** What changed in each file, read once: its lines, and the functions they're in. */
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { touchedBetween } from '../../../core/agents/swarm/overlaps';
import type { GitChange, ProjectPath, SymbolId, SymbolKind, SymbolNode } from '../../../shared';
import { api } from '../../api';
import { useGit } from '../../state/git';
import type { TouchKind } from '../blueprint/public';
import type { Source } from './store';

/** One function a change touches, with the lines it has on both sides. First and last count. */
export interface Touch {
  id: SymbolId;
  name: string;
  kind: SymbolKind;
  change: TouchKind;
  now?: [number, number];
  was?: [number, number];
}
export interface Reading {
  /** The version of git's state it was read at. Commits never change, so theirs is 0. */
  version: number;
  change: GitChange | null;
  touches: Touch[];
  problem?: string;
}
const useReadings = create<Record<string, Reading>>(() => ({}));

/** Reading functions out of huge files costs more than it tells. */
const MOST_TEXT = 400_000;
/** So many files say what a change is about. The rest is read when someone looks at it. */
const MOST_FILES = 40;
const AT_ONCE = 3;
const isSide = (source: Source): source is 'open' | 'chosen' => source === 'open' || source === 'chosen';
const plain = (text: string | null | undefined) => (text?.includes('\r') ? text.replace(/\r\n?/g, '\n') : text);

const linesOf = (node: SymbolNode): [number, number] => [node.range.start.line, node.range.end.line];
export function touchesBetween(before: SymbolNode[], after: SymbolNode[]): Touch[] {
  const was = new Map(before.map((s) => [s.id, s]));
  const now = new Map(after.map((s) => [s.id, s]));
  return touchedBetween(before, after)
    .flatMap((id): Touch[] => {
      const [old, next] = [was.get(id), now.get(id)];
      const node = next ?? old;
      if (!node || node.kind === 'file') return [];
      return [
        {
          id,
          name: node.name,
          kind: node.kind,
          change: !old ? 'added' : !next ? 'removed' : 'changed',
          ...(next ? { now: linesOf(next) } : {}),
          ...(old ? { was: linesOf(old) } : {}),
        },
      ];
    })
    .sort((a, b) => (a.now ?? a.was ?? [0])[0] - (b.now ?? b.was ?? [0])[0]);
}

async function read(source: Source, path: ProjectPath, version: number): Promise<Reading> {
  try {
    const change = isSide(source) ? await api.git.change(path, source) : await api.git.changeIn(source, path);
    const [before, after] = [plain(change.before), plain(change.after)];
    let touches: Touch[] = [];
    if (!change.binary && !change.huge && (before?.length ?? 0) + (after?.length ?? 0) < MOST_TEXT) {
      const parse = (text: string | null | undefined, at: ProjectPath) =>
        text ? api.graph.parseText(at, text).catch(() => []) : Promise.resolve([]);
      const [old, next] = await Promise.all([parse(before, path), parse(after, path)]);
      touches = touchesBetween(old, next);
    }
    return { version, change: { ...change, before, after }, touches };
  } catch (error) {
    return { version, change: null, touches: [], problem: error instanceof Error ? error.message : '' };
  }
}

const queue: Array<{ key: string; source: Source; path: ProjectPath; version: number }> = [];
const asked = new Map<string, number>();
let running = 0;
function next(): void {
  while (running < AT_ONCE && queue.length > 0) {
    const job = queue.shift()!;
    if (asked.get(job.key) !== job.version) continue;
    running++;
    void read(job.source, job.path, job.version).then((reading) => {
      running--;
      if (asked.get(job.key) === job.version) {
        asked.delete(job.key);
        useReadings.setState({ [job.key]: reading });
      }
      next();
    });
  }
}
function want(source: Source, path: ProjectPath, version: number, first: boolean): void {
  const key = `${source}:${path}`;
  if (useReadings.getState()[key]?.version === version || asked.get(key) === version) return;
  asked.set(key, version);
  const job = { key, source, path, version };
  if (first) queue.unshift(job);
  else queue.push(job);
  next();
}
// Another project's files can have the same names.
useGit.subscribe((now, before) => {
  if (now.git.kind !== 'no-project' || before.git.kind === 'no-project') return;
  queue.length = 0;
  asked.clear();
  useReadings.setState({}, true);
});

const useVersion = (source: Source) =>
  useGit((s) => (isSide(source) && s.git.kind === 'ready' ? s.git.version : 0));

/** One file's change. The last one stays in view until the new one is read, so nothing blinks. */
export function useReading(source: Source, path: ProjectPath | null): Reading | undefined {
  const version = useVersion(source);
  useEffect(() => {
    if (path) want(source, path, version, true);
  }, [source, path, version]);
  return useReadings((s) => (path ? s[`${source}:${path}`] : undefined));
}
/** Every function these files' changes touch, and the file each one is in. */
export function useTouches(source: Source, paths: ProjectPath[]) {
  const version = useVersion(source);
  const readings = useReadings();
  const list = paths.slice(0, MOST_FILES);
  const names = list.join('\n');
  useEffect(() => {
    for (const path of names ? names.split('\n') : []) want(source, path, version, false);
  }, [source, names, version]);
  return useMemo(() => {
    const files = names ? names.split('\n') : [];
    const read = files.map((path) => ({ path, reading: readings[`${source}:${path}`] }));
    const touches = read.flatMap(({ path, reading }) =>
      (reading?.touches ?? []).map((touch) => ({ ...touch, path })),
    );
    return { touches, reading: read.some((r) => !r.reading) };
  }, [source, names, readings]);
}
