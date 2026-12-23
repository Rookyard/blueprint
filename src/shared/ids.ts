import type { ProjectPath, SymbolId } from './contracts/common';
import type { SymbolNode } from './contracts/graph';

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

/**
 * What the language itself calls a type: a struct, an enum, a trait. Taken from how it's written, `pub struct
 * Cart` or `type Cart struct`. Undefined where the plain word for its kind says it as well.
 */
export function ownWord({ kind, name, signature }: Pick<SymbolNode, 'kind' | 'name' | 'signature'>) {
  if (kind !== 'class' && kind !== 'type') return undefined;
  const at = signature.search(new RegExp(`(?<![\\w$])${name.replace(/[^\w]/g, '\\$&')}(?![\\w$])`));
  if (at === -1) return undefined;
  const after = /^\s*(?:\[[^\]]*\])?\s*(struct|interface)\b/.exec(signature.slice(at + name.length))?.[1];
  if (after && /\btype\s+$/.test(signature.slice(0, at))) return after;
  return signature.slice(0, at).match(OWN_WORDS)?.pop();
}
const OWN_WORDS =
  /\b(struct|enum|trait|interface|protocol|record|object|module|union|actor|mixin|extension|namespace)\b/g;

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
