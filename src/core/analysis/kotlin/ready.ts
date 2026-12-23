/** Hides what the grammar for Kotlin can't follow. Every letter stays where it is. */

const hidden = (text: string) => text.replace(/[^\r\n]/g, '_');

/** Words that are only words of the language in front of some others: `open class`, but `open = true`. */
const SOFT =
  /(?<![\w.@$`])(open|data|value|inner|actual|expect|external|inline|enum|sealed|final|infix|operator|annotation|companion|abstract|const|override|dynamic|out)\b(?![ \t]+(?:[a-z]+[ \t]+)*(?:class|fun|val|var|interface|object|constructor|typealias)\b|[ \t]*(?:[A-Z*]|\r?\n[ \t]*(?:@|class|fun|val|var)))/g;
/** `fun List<Item>.total()` and `val Cart.isBig`: the type becomes a part of the name. */
const ADDED =
  /(?<![\w.])((?:fun|va[lr])\b(?:[ \t]*<[^()={}\n]*?>)?[ \t]+)((?:@[\w:]+[ \t]+)?[A-Z][\w.]*(?:<[^()={}\n]*>)?\??\.)(?=[\w`]+)/g;

export const ready = (text: string): string =>
  text
    .replace(ADDED, (_, before: string, type: string) => before + hidden(type))
    .replace(SOFT, (word) => `_${word.slice(1)}`)
    // An empty list in an annotation, and `suspend { }` as a value.
    .replace(/= \[\](?=[ \t]*[,)\r\n])/g, '= 00')
    .replace(/(?<==[ \t]*)suspend(?=[ \t]*\{)/g, '       ');

/** What's left when the first way doesn't do: labels, `when` with `if` in it, contexts. */
export const repairs = [
  (text: string): string | undefined => {
    const other = ready(text)
      // `context(scope: Scope)` in front of a function.
      .replace(
        /^([ \t]*)(context\([^()\n]*\))/gm,
        (_, room: string, said: string) => room + ' '.repeat(said.length),
      )
      // `is Item if item.isOpen ->`
      .replace(
        /^([ \t]*(?:is[ \t]+)?[\w.]+)([ \t]+if[ \t][^\n]*?)(?=[ \t]*->)/gm,
        (_, first: string, rest: string) => first + ' '.repeat(rest.length),
      )
      // A comma or a dot at the start of a line, and `$$"` in front of a text.
      .replace(/\$\$+(?=")/g, (signs) => ' '.repeat(signs.length));
    return other;
  },
];
