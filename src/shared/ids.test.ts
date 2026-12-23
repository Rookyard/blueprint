import { expect, test } from 'vitest';
import type { SymbolKind } from './contracts/graph';
import { ownWord } from './ids';

const word = (kind: SymbolKind, name: string, signature: string) => ownWord({ kind, name, signature });

test('a type is called what its language calls it', () => {
  expect(word('class', 'Table', 'pub struct Table<T>')).toBe('struct');
  expect(word('type', 'Report', 'pub trait Report')).toBe('trait');
  expect(word('type', 'Clock', 'fun interface Clock')).toBe('interface');
  expect(word('type', 'Light', 'enum class Light')).toBe('enum');
  expect(word('class', 'None', 'data object None : Departure')).toBe('object');
  expect(word('class', 'Server', 'type Server struct')).toBe('struct');
  expect(word('type', 'Store', 'type Store[K comparable] interface')).toBe('interface');
});
test('and by the plain word for its kind when that says as much', () => {
  expect(word('class', 'Cart', 'export class Cart extends Store<object>')).toBeUndefined();
  expect(word('type', 'Props', 'type Props = { interface: string }')).toBeUndefined();
  expect(word('type', 'Struct', 'type Struct')).toBeUndefined();
  expect(word('function', 'struct', 'struct Cart struct(int a)')).toBeUndefined();
  // Names can hold signs that mean something in a pattern.
  expect(word('class', '$cart+', 'class $cart+')).toBeUndefined();
});
