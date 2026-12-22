import { expect, it } from 'vitest';
import { findSymbols } from './ligatures';

const found = (text: string) => findSymbols(text).map((s) => s.text);
it('joins the symbols people know', () => {
  expect(found('const a = (b) => b !== c && b <= d;')).toEqual(['=>', '!==', '<=']);
  expect(found('fn(x) -> y == z')).toEqual(['->', '==']);
});
it('leaves longer runs and other meanings alone', () => {
  expect(found('a >>= 1; b <=> c; i--; x += 1; ==== <!-- -->')).toEqual([]);
});
