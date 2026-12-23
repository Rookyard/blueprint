/** Colors for languages that nobody else brings any for: Elixir, Zig and GDScript. */
import { LanguageSupport, StreamLanguage, type StringStream } from '@codemirror/language';

interface Mode {
  name: string;
  comment: string;
  keywords: string;
  /** Words that stand for a value: `true`. */
  values: string;
  types?: RegExp;
  /** After one of these words comes the name of a function. */
  makes: RegExp;
  /** What starts a text and what ends it. The longest first. */
  texts: Array<[start: RegExp, end: (start: string) => string, canGoOn?: boolean]>;
  /** What only this language has, tried before everything else. */
  own: Array<[RegExp, string]>;
}
interface State {
  end?: string;
  canGoOn?: boolean;
  isNaming: boolean;
}

const words = (text: string) => new Set(text.split(/\s+/));

function colors(mode: Mode): LanguageSupport {
  const [keywords, values] = [words(mode.keywords), words(mode.values)];
  const inText = (stream: StringStream, state: State): string => {
    while (!stream.eol()) {
      if (state.end && stream.match(state.end)) {
        state.end = undefined;
        return 'string';
      }
      if (stream.next() === '\\') stream.next();
    }
    if (!state.canGoOn) state.end = undefined;
    return 'string';
  };
  const token = (stream: StringStream, state: State): string | null => {
    if (state.end !== undefined) return inText(stream, state);
    if (stream.eatSpace()) return null;
    if (stream.match(mode.comment)) {
      stream.skipToEnd();
      return 'comment';
    }
    const isNaming = state.isNaming;
    state.isNaming = false;
    for (const [pattern, style] of mode.own) if (stream.match(pattern)) return style;
    for (const [start, end, canGoOn] of mode.texts) {
      const found = stream.match(start) as RegExpMatchArray | null;
      if (!found) continue;
      state.end = end(found[0]);
      state.canGoOn = canGoOn;
      return inText(stream, state);
    }
    if (stream.match(/^0[xob][\da-f_]+|^\d[\d_]*(\.\d[\d_]*)?(e[+-]?\d+)?/i)) return 'number';
    const found = stream.match(/^[\p{L}_][\p{L}\p{N}_]*/u) as RegExpMatchArray | null;
    if (found) {
      const [word] = found;
      if (isNaming) return 'variableName.function.definition';
      if (keywords.has(word)) {
        state.isNaming = mode.makes.test(word);
        return 'keyword';
      }
      if (values.has(word)) return 'atom';
      if (/^\p{Lu}/u.test(word) || mode.types?.test(word)) return 'typeName';
      return stream.peek() === '(' ? 'variableName.function' : 'variableName';
    }
    if (stream.match(/^[-+*/%=<>!&|^~?:.]+/)) return 'operator';
    stream.next();
    return null;
  };
  const language = StreamLanguage.define<State>({
    name: mode.name,
    startState: () => ({ isNaming: false }),
    copyState: (state) => ({ ...state }),
    token,
    languageData: {
      commentTokens: { line: mode.comment },
      closeBrackets: { brackets: ['(', '[', '{', '"'] },
    },
  });
  return new LanguageSupport(language);
}

const CLOSES: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };

export const elixir = () =>
  colors({
    name: 'elixir',
    comment: '#',
    keywords: `def defp defmodule defmacro defmacrop defstruct defprotocol defimpl defdelegate defguard defguardp defexception
      defoverridable do end if else unless case cond when with for fn after rescue catch try receive raise reraise throw
      quote unquote unquote_splicing import alias require use and or not in super`,
    values: 'true false nil',
    makes: /^(def|defp|defmacro|defmacrop|defdelegate|defguard|defguardp)$/,
    texts: [
      [/^~[a-zA-Z]+("""|''')/, (start) => start.slice(-3), true],
      [/^~[a-zA-Z]+["'/|([{<]/, (start) => CLOSES[start.slice(-1)] ?? start.slice(-1), true],
      [/^"""/, () => '"""', true],
      [/^'''/, () => "'''", true],
      [/^"/, () => '"', true],
      [/^'/, () => "'", true],
    ],
    own: [
      [/^:"[^"]*"|^:[\p{L}_][\p{L}\p{N}_@]*[?!]?/u, 'atom'],
      [/^[\p{L}_][\p{L}\p{N}_]*[?!]?:(?=\s)/u, 'propertyName'],
      [/^@[a-z_]\w*/, 'propertyName'],
      [/^[a-z_]\w*[?!](?=\()/, 'variableName.function'],
      [/^&\d+/, 'atom'],
      [/^\?\\?./, 'string'],
    ],
  });

export const zig = () =>
  colors({
    name: 'zig',
    comment: '//',
    keywords: `addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else
      enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend opaque or orelse packed pub
      resume return struct suspend switch test threadlocal try union usingnamespace var volatile while`,
    values: 'true false null undefined unreachable',
    types:
      /^([iu]\d+|f(16|32|64|80|128)|[iu]size|c_\w+|bool|void|noreturn|type|anyerror|anyopaque|comptime_(int|float))$/,
    makes: /^fn$/,
    texts: [
      [/^@?"/, () => '"'],
      [/^'/, () => "'"],
    ],
    own: [
      [/^\\\\.*/, 'string'],
      [/^@[a-zA-Z_]\w*/, 'variableName.function'],
      [/^\.[a-z_]\w*(?=\s*=[^=>])/, 'propertyName'],
    ],
  });

export const gdscript = () =>
  colors({
    name: 'gdscript',
    comment: '#',
    keywords: `if elif else for while match when break continue pass return class class_name extends is in as self super signal func
      static const enum var breakpoint preload await yield assert and or not set get onready export tool setget remote master
      puppet remotesync mastersync puppetsync`,
    values: 'true false null PI TAU INF NAN',
    types: /^(int|float|bool|void)$/,
    makes: /^(func|signal)$/,
    texts: [
      [/^[&^r]?"""/, () => '"""', true],
      [/^[&^r]?'''/, () => "'''", true],
      [/^[&^r]?"/, () => '"'],
      [/^[&^r]?'/, () => "'"],
    ],
    own: [
      [/^@[a-z_]\w*/, 'keyword'],
      [/^\$%?(?:"[^"]*"|[\p{L}_][\p{L}\p{N}_]*(?:\/%?[\p{L}_.][\p{L}\p{N}_.]*)*)/u, 'string'],
    ],
  });
