/** What a person means when they point at a word: `this.cart.items[0]` up to the word, never a call. */
const NAME = /[\w$]/;

/** `column` counts from 0. Null when it can't be looked up without running something. */
export function expressionAt(
  line: string,
  column: number,
): { text: string; from: number; to: number } | null {
  let from = column;
  let to = column;
  while (from > 0 && NAME.test(line.charAt(from - 1))) from--;
  while (to < line.length && NAME.test(line.charAt(to))) to++;
  if (from === to || /\d/.test(line.charAt(from))) return null;
  // `@name` in Ruby.
  while (line.charAt(from - 1) === '@') from--;
  const word = from;
  for (;;) {
    const before = line.slice(0, from);
    const dot = /(\?\.|\.|(?<=[\w\])])->)$/.exec(before);
    if (!dot) break;
    let at = from - dot[0].length;
    // `...rest` is not a dot after something.
    if (dot[0] === '.' && line.charAt(at - 1) === '.') break;
    // Places in a list, as long as they're written out: `[0]`, `["name"]`, `[index]`.
    for (;;) {
      const place = /\[(?:[\w$.]+|"[^"]*"|'[^']*')\]$/.exec(line.slice(0, at));
      if (!place) break;
      at = place.index;
    }
    let start = at;
    while (start > 0 && NAME.test(line.charAt(start - 1))) start--;
    if (start === at) return null;
    from = start;
  }
  return { text: line.slice(from, to), from: word, to };
}
