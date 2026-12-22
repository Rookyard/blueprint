import type { ProjectPath, SymbolId } from './contracts/common';

/** `src/cart.ts` + `Cart.add` gives `src/cart.ts#Cart.add`. */
export function symbolId(path: ProjectPath, qualifiedName: string): SymbolId {
  return `${path}#${qualifiedName}`;
}
export function pathOfSymbol(id: SymbolId): ProjectPath {
  const hash = id.indexOf('#');
  return hash === -1 ? id : id.slice(0, hash);
}
export function nameOfSymbol(id: SymbolId): string {
  const hash = id.indexOf('#');
  return hash === -1 ? (id.split('/').pop() ?? id) : id.slice(hash + 1);
}

let counter = 0;
/** Sortable, unique within this computer: time, a counter and randomness. */
export function newId(prefix: string): string {
  counter = (counter + 1) % 1296;
  const time = Date.now().toString(36).padStart(9, '0');
  const random = Math.floor(Math.random() * 36 ** 5)
    .toString(36)
    .padStart(5, '0');
  return `${prefix}_${time}${counter.toString(36).padStart(2, '0')}${random}`;
}
