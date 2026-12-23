import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countWords } from './words.js';

test('the most used word comes first', () => {
  assert.deepEqual(countWords('The boat, the tide and the boat').slice(0, 2), [
    { text: 'the', count: 3 },
    { text: 'boat', count: 2 },
  ]);
});
