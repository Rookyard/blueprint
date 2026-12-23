function splitWords(text) {
  return text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
}

/** Every word and how often it's there, the most used first. */
function countWords(text) {
  const counts = new Map();
  for (const word of splitWords(text)) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts]
    .map(([text, count]) => ({ text, count }))
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
}

// The page needs no modules. This line lets the test read the file too.
if (typeof module !== 'undefined') module.exports = { countWords };
