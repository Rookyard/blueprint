import { expect, it } from 'vitest';
import { descendantsIn } from './family';

it('finds children of children, and nobody else', () => {
  const table = '    1     0\n  100     1\n  101   100\n  102   101\n  200     1\n  201   200\n\n';
  expect(descendantsIn(table, 100)).toEqual([101, 102]);
  expect(descendantsIn(table, 102)).toEqual([]);
  expect(descendantsIn('garbage\n', 1)).toEqual([]);
});
