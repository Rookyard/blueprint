const assert = require('node:assert/strict');
const { countWords } = require('./words.js');

assert.deepEqual(countWords('The boat, the tide and the boat').slice(0, 2), [
  { text: 'the', count: 3 },
  { text: 'boat', count: 2 },
]);
