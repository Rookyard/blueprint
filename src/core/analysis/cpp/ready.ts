/**
 * What stands in the way of the grammar in C++ besides what `c/ready.ts` knows: words that Qt and Unreal
 * put into classes, and macros without a semicolon. Every letter stays where it is.
 */
import { blank, withoutNotes, withoutText } from '../c/ready';

/** Behind the bracket that closes the one at `from`. Undefined when that's far away. */
export function behind(text: string, from: number): number | undefined {
  let depth = 0;
  const end = Math.min(text.length, from + 4000);
  for (let at = from; at < end; at++) {
    const sign = text[at];
    if (sign === '"') {
      for (at++; at < end && text[at] !== '"' && text[at] !== '\n'; at++) if (text[at] === '\\') at++;
    } else if (sign === '(') depth++;
    else if (sign === ')' && --depth === 0) return at + 1;
  }
  return undefined;
}
export const hide = (text: string, pieces: Array<[number, number]>): string => {
  if (pieces.length === 0) return text;
  let out = '';
  let at = 0;
  for (const [from, to] of pieces) {
    if (from < at) continue;
    out += text.slice(at, from) + blank(text.slice(from, to));
    at = to;
  }
  return out + text.slice(at);
};

/** On a line that starts with `#`. */
const isDirective = (text: string, at: number) =>
  /^[ \t]*#/.test(text.slice(text.lastIndexOf('\n', at - 1) + 1, at));

const KNOWN =
  /\b(?:Q_(?:OBJECT|GADGET\w*|PROPERTY|CLASSINFO|INTERFACES|ENUMS?|FLAGS?|ENUM_NS|NAMESPACE\w*|DISABLE_\w+|DECLARE_(?:PRIVATE|PUBLIC|TR_FUNCTIONS|INTERFACE)\w*|INVOKABLE|SCRIPTABLE|SLOTS?|SIGNALS?|EMIT|DECL_\w+|REVISION|PLUGIN_METADATA)|QML_\w+|GENERATED_\w*BODY|U(?:CLASS|STRUCT|ENUM|INTERFACE|FUNCTION|PROPERTY|PARAM|META|DELEGATE)|UE_DEPRECATED|FORCEINLINE\w*|signals|slots|emit)\b/g;

/** Qt's and Unreal's own words, which say nothing about what the code does. */
function withoutFrameworks(text: string): string {
  if (
    !/\bQ_[A-Z]|\bQML_[A-Z]|\bGENERATED_|\bU(?:CLASS|STRUCT|ENUM|PROPERTY|FUNCTION)\b|\bFORCEINLINE|\bslots\b|\bemit\b/.test(
      text,
    )
  )
    return text;
  const pieces: Array<[number, number]> = [];
  for (const match of text.matchAll(KNOWN)) {
    const [word] = match;
    const from = match.index;
    let to = from + word.length;
    const rest = /^[ \t]*/.exec(text.slice(to, to + 80))?.[0].length ?? 0;
    const next = text[to + rest] ?? '';
    if (isDirective(text, from)) continue;
    if (/^(signals|Q_SIGNALS?)$/.test(word)) {
      if (next === '(') continue;
      if (word !== 'Q_SIGNAL' && next !== ':') continue;
      if (next === ':') to += rest + 1;
    } else if (/^(slots|Q_SLOTS)$/.test(word)) {
      if (next !== ':') continue;
    } else if (word === 'emit') {
      // `out.emit(1)` is somebody's own, `emit changed(1)` is Qt's.
      if (rest === 0 || !/[A-Za-z_]/.test(next)) continue;
    } else if (next === '(') {
      const end = behind(text, to + rest);
      if (end === undefined) continue;
      to = end;
      if (text[to] === ';') to++;
    }
    pieces.push([from, to]);
  }
  return hide(text, pieces);
}

/** Behind `#if 0`, and an `extern "C" {` that only C++ sees, whose end is far away. */
function withoutOff(text: string): string {
  if (!/__cplusplus|#[ \t]*if[ \t]+0\b/.test(text)) return text;
  return text.replace(
    /^([ \t]*#[ \t]*(?:if(?:def)?\b[^\n]*__cplusplus|if[ \t]+0\b)[^\n]*\n)((?:(?![ \t]*#[ \t]*(?:if|else|elif|endif))[^\n]*\n)*)(?=[ \t]*#[ \t]*(?:else|elif|endif))/gm,
    (all, first: string, inside: string) =>
      /^[ \t]*#[ \t]*if[ \t]+0/.test(first) || /^\s*(extern\s+"C"\s*\{|\}[^\n{}]*)\s*$/.test(inside)
        ? first + blank(inside)
        : all,
  );
}

export const ready = (text: string): string => withoutFrameworks(withoutOff(text));

const SHOUTED = '[A-Z_][A-Z0-9_]{2,}';
/** `SHOP_API Cart* make()`, `int go() NOTHROW {`, `class SHOP_API Cart`, `int count GUARDED_BY(lock);`. */
export function withoutMarks(text: string): string {
  const next = (withoutNotes(text) ?? text)
    .replace(
      new RegExp(
        `^([ \\t]*(?:(?:static|extern|inline|const|constexpr|virtual|explicit|friend)[ \\t]+)*)((?:${SHOUTED}(?:\\([^()\\n]*\\))?[ \\t]+)+)(?=(?:(?:const|static|inline|virtual|explicit|constexpr|typename|unsigned)[ \\t]+)*(?:[A-Za-z_][\\w:]*[a-z][\\w:]*(?:<[^;(){}\\n]*>)?[ \\t*&]+[\\w*&:~]|(?:\\w+(?:<[^;(){}\\n]*>)?::)+(?:~?\\w+[ \\t]*\\(|operator)|~?[A-Z]\\w*[a-z]\\w*\\())`,
        'gm',
      ),
      (_, before: string, marks: string) => before + blank(marks),
    )
    // What it's made of says that no type is meant, so what comes next may be a constructor.
    .replace(
      /(^|[\s;{}])([A-Z][A-Z0-9_]*(?:CONSTEXPR|INLINE|_API|EXPORT|NODISCARD|DEPRECATED|_DECL)[A-Z0-9_]*[ \t]+)(?=[\w~])/g,
      (all, before: string, mark: string, at: number, whole: string) =>
        isDirective(whole, at + before.length) ? all : before + blank(mark),
    )
    .replace(
      /([\w\])])([ \t]+[A-Z_]*(?:GUARDED_BY|GUARDED_VAR|REQUIRES|EXCLUDES|ACQUIRE\w*|RELEASE\w*|LOCKS_\w+|LIFETIME_BOUND)(?:\([^()\n]*\))?)(?=\s*[;={])/g,
      (_, before: string, mark: string) => before + blank(mark),
    );
  return next;
}

/** `DISABLE_COPY(Cart)` on a line of its own, without a semicolon, where something else begins. */
export function withoutLoose(text: string): string {
  const bare = withoutText(text).replace(/^[ \t]*#(\\\r?\n|[^\n])*/gm, (all) =>
    blank(all).replace(/ $/, ';'),
  );
  const pieces: Array<[number, number]> = [];
  /** The last thing before this one, where it ends. */
  let last = -1;
  for (const match of bare.matchAll(
    new RegExp(`^([ \\t]*)(${SHOUTED})\\b(?=[ \\t]*(\\(|\\{|\\r?$))`, 'gm'),
  )) {
    const from = match.index + (match[1]?.length ?? 0);
    let to = from + (match[2]?.length ?? 0);
    const hasList = match[3] === '(';
    if (hasList) {
      const end = behind(bare, bare.indexOf('(', to));
      if (end === undefined) continue;
      to = end;
    }
    let after = to;
    while (after < bare.length && /[ \t]/.test(bare[after]!)) after++;
    if (after < bare.length && !(hasList ? /[\r\n]/ : /[\r\n{]/).test(bare[after]!)) continue;
    while (after < bare.length && /\s/.test(bare[after]!)) after++;
    let before = from - 1;
    while (before >= 0 && before !== last && /\s/.test(bare[before]!)) before--;
    const isStart = before < 0 || before === last || /[;{}:]/.test(bare[before]!);
    const next = bare[after] ?? '';
    // Not the last name of an enum, what a value goes on with, or a test that a macro makes.
    if (!isStart || (hasList ? /[{.,=?)+*/|&-]/ : /[^\w~#[{]/).test(next)) continue;
    pieces.push([from, to]);
    last = to - 1;
  }
  return hide(text, pieces);
}
