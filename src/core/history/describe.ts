/** Turns steps into what a person reads: lines added and removed, functions touched, a title. */
import { diffLines } from 'diff';
import type { FileEdit, ProjectPath, TouchedSymbol } from '../../shared';
import { baseName } from '../../shared';
import { Pace } from '../files/pace';
import { looksBinary, toText } from '../platform';
import { type Entry, isBig, type Key, type Run, realRuns, shown } from './journal';

export type ReadKey = (key: string) => Promise<Uint8Array | null>;
/** Which functions a change touched. Reading code takes a compiler, so the desktop asks another process. */
export type Touched = (
  path: ProjectPath,
  before: string | null,
  after: string | null,
) => Promise<TouchedSymbol[]>;
const touchedHere: Touched = async (...change) =>
  (await import('../analysis/touched')).touchedSymbols(...change);

/** Reading functions out of huge files costs more than it tells. */
const SYMBOL_LIMIT = 400_000;
/** A checkout can change thousands of files at once: list them all, look closely at the first. */
const CLOSE_LOOK = 300;

export function countLines(before: string, after: string): { plus: number; minus: number } {
  if (before === after) return { plus: 0, minus: 0 };
  if (before === '' || after === '') {
    const lines = (text: string) =>
      text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
    return { plus: lines(after), minus: lines(before) };
  }
  const parts = diffLines(before, after, { timeout: 100 });
  let plus = 0;
  let minus = 0;
  if (parts) {
    for (const part of parts) {
      if (part.added) plus += part.count;
      if (part.removed) minus += part.count;
    }
    return { plus, minus };
  }
  // Too different to compare closely: count the lines that only one side has.
  const seen = new Map<string, number>();
  for (const line of before.split('\n')) seen.set(line, (seen.get(line) ?? 0) + 1);
  for (const line of after.split('\n')) {
    const left = seen.get(line) ?? 0;
    if (left > 0) seen.set(line, left - 1);
    else plus++;
  }
  for (const left of seen.values()) minus += left;
  return { plus, minus };
}

interface Facts {
  plus: number;
  minus: number;
  binary: boolean;
  symbols: TouchedSymbol[];
}
const nothing: Facts = { plus: 0, minus: 0, binary: false, symbols: [] };

export async function compare(
  path: ProjectPath,
  before: Key,
  after: Key,
  read: ReadKey,
  closely = true,
  touched = touchedHere,
): Promise<Facts> {
  if (isBig(before) || isBig(after)) return nothing;
  const a = before ? await read(before) : null;
  const b = after ? await read(after) : null;
  if ((a && looksBinary(a)) || (b && looksBinary(b))) return { ...nothing, binary: true };
  const old = a ? toText(a) : '';
  const now = b ? toText(b) : '';
  const small = old.length + now.length < SYMBOL_LIMIT;
  let symbols: TouchedSymbol[] = [];
  if (closely && small) {
    try {
      symbols = await touched(path, a ? old : null, b ? now : null);
    } catch (error) {
      console.warn('[timeline] could not list the functions in', path, error);
    }
  }
  return { ...countLines(old, now), binary: false, symbols };
}

const factsOf = new WeakMap<Run, { after: Key; facts: Facts }>();
async function runFacts(
  path: ProjectPath,
  run: Run,
  read: ReadKey,
  closely: boolean,
  touched?: Touched,
): Promise<Facts> {
  const known = factsOf.get(run);
  if (known && known.after === run.after) return known.facts;
  const facts = await compare(path, run.before, run.after, read, closely, touched);
  factsOf.set(run, { after: run.after, facts });
  return facts;
}

/**
 * The files of a moment that these paths have something to do with, and paths that no longer belong
 * in its list: a file made and removed again, or the old name of a moved one.
 */
export async function describeFiles(
  entry: Entry,
  paths: Iterable<ProjectPath>,
  read: ReadKey,
  functions?: Touched,
): Promise<{ files: FileEdit[]; gone: ProjectPath[] }> {
  const touched = new Set(paths);
  const moves = pairMoves(entry);
  for (const [to, from] of moves) {
    if (touched.has(to)) touched.add(from);
    if (touched.has(from)) touched.add(to);
  }
  const movedAway = new Set(moves.values());
  const files: FileEdit[] = [];
  const gone: ProjectPath[] = [];
  let looked = entry.runs.size - touched.size;
  const pace = new Pace();
  for (const path of touched) {
    // Two thousand files at once would hold up the whole app for seconds.
    await pace.rest();
    const runs = realRuns(entry, path);
    const first = runs[0];
    const last = runs.at(-1);
    if (!first || !last || movedAway.has(path)) {
      gone.push(path);
      continue;
    }
    const closely = looked++ < CLOSE_LOOK;
    const from = moves.get(path);
    if (from !== undefined) {
      const before = entry.runs.get(from)?.[0]?.before ?? null;
      const facts = await compare(path, before, last.after, read, closely, functions);
      files.push({ path, from, change: 'moved', before: shown(before), after: shown(last.after), ...facts });
      continue;
    }
    const facts = await Promise.all(runs.map((run) => runFacts(path, run, read, closely, functions)));
    const notKept = runs.some((run) => isBig(run.before) || isBig(run.after));
    files.push({
      path,
      change: first.before === null ? 'added' : last.after === null ? 'removed' : 'changed',
      before: shown(first.before),
      after: shown(last.after),
      plus: facts.reduce((n, f) => n + f.plus, 0),
      minus: facts.reduce((n, f) => n + f.minus, 0),
      binary: facts.some((f) => f.binary),
      symbols: joinSymbols(facts.map((f) => f.symbols)),
      ...(notKept ? { notKept } : {}),
      ...(runs.length > 1
        ? {
            runs: runs.map((run, i) => ({
              before: shown(run.before),
              after: shown(run.after),
              plus: facts[i]?.plus ?? 0,
              minus: facts[i]?.minus ?? 0,
            })),
          }
        : {}),
    });
  }
  return { files, gone };
}

/** New name to old name, for files that left one place and turned up in another with the same contents. */
function pairMoves(entry: Entry): Map<ProjectPath, ProjectPath> {
  const left = new Map<string, ProjectPath[]>();
  for (const [path, runs] of entry.runs) {
    const before = runs[0]?.before;
    if (before && !isBig(before) && runs.at(-1)?.after === null) {
      left.set(before, [...(left.get(before) ?? []), path]);
    }
  }
  const moves = new Map<ProjectPath, ProjectPath>();
  if (left.size === 0) return moves;
  for (const [path, runs] of entry.runs) {
    const first = runs[0];
    if (first?.before !== null || !first.arrived || runs.at(-1)?.after === null) continue;
    const from = left.get(first.arrived);
    if (!from) continue;
    // Several files can have the same contents. The one that kept its name is the likeliest.
    const same = from.findIndex((p) => baseName(p) === baseName(path));
    const [found] = from.splice(Math.max(0, same), 1);
    if (found !== undefined) moves.set(path, found);
    if (from.length === 0) left.delete(first.arrived);
  }
  return moves;
}

function joinSymbols(lists: TouchedSymbol[][]): TouchedSymbol[] {
  if (lists.length === 1) return lists[0] ?? [];
  const all = new Map<string, TouchedSymbol>();
  for (const symbol of lists.flat()) {
    const old = all.get(symbol.id);
    if (!old) all.set(symbol.id, symbol);
    else if (old.change === 'added' && symbol.change === 'removed') all.delete(symbol.id);
    else if (old.change === 'removed') all.set(symbol.id, { ...symbol, change: 'changed' });
    else if (symbol.change === 'removed') all.set(symbol.id, symbol);
  }
  return [...all.values()];
}

/** "Changed cart.ts", "Moved cart.ts to src/shop", "Changed cart.ts and 3 more files". */
export function titleFor(files: FileEdit[]): string {
  const [one, two] = files;
  if (!one) return 'Changed something and put it back';
  const name = (f: FileEdit) => baseName(f.path);
  if (!two) {
    if (one.change === 'moved' && one.from !== undefined) {
      if (name(one) !== baseName(one.from)) return `Renamed ${baseName(one.from)} to ${name(one)}`;
      const folder = one.path.slice(0, -name(one).length - 1);
      return `Moved ${name(one)} to ${folder === '' ? 'the top folder' : folder}`;
    }
    const verb = { added: 'Added', changed: 'Changed', removed: 'Removed', moved: 'Moved' }[one.change];
    return `${verb} ${name(one)}`;
  }
  const kinds = new Set(files.map((f) => f.change));
  const only = kinds.size === 1 ? one.change : 'changed';
  const verb = { added: 'Added', changed: 'Changed', removed: 'Removed', moved: 'Moved' }[only];
  if (files.length === 2) return `${verb} ${name(one)} and ${name(two)}`;
  return `${verb} ${name(one)} and ${files.length - 1} more files`;
}
