/** Recognises boxes that were renamed or moved, for notes and the timeline. */
import type { SymbolId, SymbolNode } from '../../shared';
import { nameOfSymbol } from '../../shared';

export interface SymbolMatch {
  before: SymbolId;
  after: SymbolId;
  /**
   * `same`: nothing about its code changed. `changed`: same place, other code.
   * `renamed`: same file, other name. `moved`: another file or another parent.
   */
  how: 'same' | 'changed' | 'renamed' | 'moved';
}

/**
 * Pairs up two readings of the same code. Something that isn't in the answer was removed or is new.
 * Cautious on purpose: a note on the wrong function is worse than a note that says it lost its place.
 */
export function matchSymbols(before: SymbolNode[], after: SymbolNode[]): SymbolMatch[] {
  const now = new Map(after.map((symbol) => [symbol.id, symbol]));
  const old = new Map(before.map((symbol) => [symbol.id, symbol]));
  const taken = new Set<SymbolId>();
  const matches = new Map<SymbolId, SymbolMatch>();
  const pair = (from: SymbolNode, to: SymbolNode, how: SymbolMatch['how']) => {
    matches.set(from.id, { before: from.id, after: to.id, how });
    taken.add(to.id);
  };

  for (const symbol of before) {
    const same = now.get(symbol.id);
    if (same && same.bodyHash === symbol.bodyHash) pair(symbol, same, 'same');
  }

  const byHash = new Map<string, SymbolNode[]>();
  for (const symbol of after) {
    if (taken.has(symbol.id) || old.has(symbol.id)) continue;
    const key = `${family(symbol)}:${symbol.bodyHash}`;
    const list = byHash.get(key);
    if (list) list.push(symbol);
    else byHash.set(key, [symbol]);
  }
  const howOf = (from: SymbolNode, to: SymbolNode): SymbolMatch['how'] =>
    from.path === to.path && parentName(from) === parentName(to) ? 'renamed' : 'moved';

  for (const symbol of before) {
    if (matches.has(symbol.id)) continue;
    const stayed = now.get(symbol.id);
    const candidates = (byHash.get(`${family(symbol)}:${symbol.bodyHash}`) ?? []).filter(
      (s) => !taken.has(s.id),
    );
    const sameName = candidates.filter((s) => s.name === symbol.name);
    const sameFile = candidates.filter((s) => s.path === symbol.path);
    const choice =
      sameName.length === 1
        ? sameName[0]
        : candidates.length === 1
          ? candidates[0]
          : sameName.length === 0 && sameFile.length === 1
            ? sameFile[0]
            : undefined;
    // `() => {}` looks like every other empty function, so a lone match of something tiny proves nothing.
    const isTelling =
      choice && (choice.name === symbol.name || symbol.lines > 1 || symbol.signature.length > 24);
    if (choice && isTelling) pair(symbol, choice, howOf(symbol, choice));
    else if (stayed) pair(symbol, stayed, 'changed');
  }

  // Members follow their class to its new name or place, even when their own code changed too.
  const byParent = new Map<string, SymbolNode>();
  for (const symbol of after) {
    if (symbol.parentId && !taken.has(symbol.id))
      byParent.set(`${symbol.parentId}\u0000${symbol.name}`, symbol);
  }
  for (const symbol of before) {
    if (matches.has(symbol.id) || !symbol.parentId) continue;
    const parent = matches.get(symbol.parentId);
    const found = parent && byParent.get(`${parent.after}\u0000${symbol.name}`);
    if (found && !taken.has(found.id)) pair(symbol, found, 'moved');
  }
  return before.flatMap((symbol) => matches.get(symbol.id) ?? []);
}

/** A function that became a hook or a component by its new name is still the same function. */
function family(symbol: SymbolNode): string {
  return ['function', 'component', 'hook', 'method'].includes(symbol.kind) && symbol.signature.includes('(')
    ? 'function'
    : symbol.kind;
}
function parentName(symbol: SymbolNode): string {
  const name = nameOfSymbol(symbol.id);
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(0, dot);
}
