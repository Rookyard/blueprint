class Word {
  const Word(this.text, this.count);

  final String text;
  final int count;
}

List<String> _splitWords(String text) => RegExp(r"[\p{L}\p{N}']+", unicode: true)
    .allMatches(text.toLowerCase())
    .map((match) => match[0]!)
    .toList();

int _byCount(Word a, Word b) =>
    a.count == b.count ? a.text.compareTo(b.text) : b.count - a.count;

/// Every word and how often it's there, the most used first.
List<Word> countWords(String text) {
  final counts = <String, int>{};
  for (final word in _splitWords(text)) {
    counts[word] = (counts[word] ?? 0) + 1;
  }
  final words = [for (final entry in counts.entries) Word(entry.key, entry.value)];
  words.sort(_byCount);
  return words;
}
