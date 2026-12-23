import { expect, test } from 'vitest';
import { countWords } from './words';

test('the most used word comes first', () => {
  expect(countWords('The boat, the tide and the boat').slice(0, 2)).toEqual([
    { text: 'the', count: 3 },
    { text: 'boat', count: 2 },
  ]);
});
