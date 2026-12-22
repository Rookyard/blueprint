/**
 * Stand-in until the `analysis` area's own version lands. Same signature: take theirs on a conflict.
 * Which functions a change touched, by comparing each one's text on both sides.
 */
import type { SymbolNode, TouchedSymbol } from '../../shared';
import { extensionOf } from '../../shared';
import { parseTypeScript } from './typescript';

const READS = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']);

export function touchedSymbols(path: string, before: string | null, after: string | null): TouchedSymbol[] {
  if (!READS.has(extensionOf(path))) return [];
  const read = (text: string | null) => {
    const symbols = new Map<string, SymbolNode>();
    if (text === null) return symbols;
    try {
      for (const symbol of parseTypeScript(path, text).symbols) symbols.set(symbol.id, symbol);
    } catch {
      // Code that can't be read has no functions to list.
    }
    return symbols;
  };
  const old = read(before);
  const now = read(after);
  const touched: TouchedSymbol[] = [];
  for (const [id, { name, bodyHash }] of now) {
    const was = old.get(id);
    if (!was) touched.push({ id, name, change: 'added' });
    else if (was.bodyHash !== bodyHash) touched.push({ id, name, change: 'changed' });
  }
  for (const [id, { name }] of old) if (!now.has(id)) touched.push({ id, name, change: 'removed' });
  return touched;
}
