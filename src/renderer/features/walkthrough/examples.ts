/** Finds a function that's good to explain a project with: a few connections, short, and not a config file. */
import type { ProjectPath, SymbolId, SymbolNode, Wire } from '../../../shared';
import { nameOfSymbol, pathOfSymbol } from '../../../shared';

export interface Code {
  symbols: Record<SymbolId, SymbolNode>;
  files: Record<ProjectPath, { symbols: SymbolId[] }>;
  into: ReadonlyMap<SymbolId, Wire[]>;
  out: ReadonlyMap<SymbolId, Wire[]>;
}

const KINDS: Partial<Record<SymbolNode['kind'], number>> = {
  function: 2,
  component: 2,
  hook: 2,
  method: 0,
  class: -1,
};
/** Beside the project itself: tests, settings, things that were made by a program. */
const ASIDE =
  /(^|\/)(\.[^/]+|__?tests?__?|tests?|spec|e2e|testing|mocks?|__mocks__|fixtures?|examples?|docs?|scripts?|tools?|bench(marks?)?|vendor|third_party|generated|gen|dist|build|migrations|config)\//i;
const ASIDE_FILE =
  /(\.(test|spec|config|conf|stories|gen|generated|min|d)\.[a-z]+|_test\.(go|py)|Tests?\.(java|swift)|(^|\/)(test_[^/]*|conftest|setup|manage|settings)\.py)$/i;
const DULL = /^(_.*|main|default|index|init|run|setup|render|constructor|new|get|set|.{1,2})$/i;
export const isAside = (path: ProjectPath) => ASIDE.test(path) || ASIDE_FILE.test(path);

/** Whether it can stand in the middle of the story at all. */
export const isFunction = (symbol: SymbolNode | undefined): symbol is SymbolNode =>
  symbol !== undefined && KINDS[symbol.kind] !== undefined;

const related = (a: SymbolId, b: SymbolId) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
/** The other boxes on one side of it, each once, in the order they came. */
export function others(id: SymbolId, wires: Wire[] | undefined, end: 'from' | 'to'): SymbolId[] {
  const found = new Set<SymbolId>();
  for (const wire of wires ?? []) if (!related(id, wire[end])) found.add(wire[end]);
  return [...found];
}

function score(symbol: SymbolNode, code: Code): number {
  const users = others(symbol.id, code.into.get(symbol.id), 'from');
  const uses = others(symbol.id, code.out.get(symbol.id), 'to').length;
  let points = KINDS[symbol.kind] ?? 0;
  points +=
    users.length === 0 ? 0 : users.length === 1 ? 4 : users.length <= 4 ? 7 : users.length <= 8 ? 4 : 1;
  points += uses === 0 ? 0 : uses <= 4 ? 3 : uses <= 8 ? 2 : 0;
  // A wire that leaves the file is a wire you can see from further away.
  if (users.some((id) => pathOfSymbol(id) !== symbol.path)) points += 2;
  const { lines } = symbol;
  points += lines >= 6 && lines <= 45 ? 3 : lines >= 3 && lines <= 90 ? 1 : lines > 200 ? -3 : 0;
  if (symbol.doc) points += 2;
  if (symbol.exported) points += 1;
  // Further down in a long file it isn't in the short list on the file's box.
  if ((code.files[symbol.path]?.symbols.indexOf(symbol.id) ?? 0) > 5) points -= 3;
  if (DULL.test(symbol.name)) points -= 6;
  // Only when there's nothing else, however well connected it is.
  if (isAside(symbol.path)) points -= 40;
  return points;
}

/** The best one, or null when there are no functions. `within` keeps it to some of the files. */
export function pickExample(code: Code, within?: (path: ProjectPath) => boolean): SymbolId | null {
  let best: SymbolNode | null = null;
  let most = Number.NEGATIVE_INFINITY;
  for (const symbol of Object.values(code.symbols)) {
    if (!isFunction(symbol) || (within && !within(symbol.path))) continue;
    // Nobody can point at something without a name.
    if (!symbol.name || symbol.name.startsWith('(')) continue;
    const points = score(symbol, code);
    if (points > most || (points === most && best !== null && symbol.id < best.id)) {
      best = symbol;
      most = points;
    }
  }
  return best?.id ?? null;
}

const shortName = (id: SymbolId, code: Code) => code.symbols[id]?.name ?? nameOfSymbol(id);
/** "App", "App and TimerDial", "App, TimerDial and 2 more" */
function list(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}
/** Who's around it, in one short sentence that is true. */
export function sayTies(id: SymbolId, code: Code): string {
  const names = (ids: SymbolId[]) => [...new Set(ids.map((one) => shortName(one, code)))];
  const users = names(others(id, code.into.get(id), 'from'));
  if (users.length > 0) return `${list(users)} ${users.length === 1 ? 'uses' : 'use'} it.`;
  const uses = names(others(id, code.out.get(id), 'to'));
  if (uses.length > 0) return `It uses ${list(uses)}.`;
  return 'Nothing else uses it yet.';
}
