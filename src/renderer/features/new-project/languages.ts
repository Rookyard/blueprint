/** The languages a new project can be in, and the words people look for them with. */
import type { LanguageId } from '../../../shared';

export interface Offered {
  id: LanguageId;
  name: string;
  /** Two or three letters on its flag. */
  mark: string;
  /** Its place in the theme's eight colors for agents. The building site uses the same ones. */
  hue: number;
  /** Other words for it, and what people make with it. */
  also: string;
}
export const OFFERED: Offered[] = [
  { id: 'typescript', name: 'TypeScript', mark: 'TS', hue: 1, also: 'web website page app node react vite' },
  { id: 'javascript', name: 'JavaScript', mark: 'JS', hue: 4, also: 'web node' },
  { id: 'html', name: 'HTML & CSS', mark: '<>', hue: 0, also: 'css js javascript web website page site' },
  { id: 'python', name: 'Python', mark: 'PY', hue: 1, also: 'data science script' },
  { id: 'rust', name: 'Rust', mark: 'RS', hue: 4, also: 'cargo' },
  { id: 'go', name: 'Go', mark: 'GO', hue: 5, also: 'golang' },
  { id: 'csharp', name: 'C#', mark: 'C#', hue: 3, also: 'csharp sharp dotnet .net unity game' },
  { id: 'cpp', name: 'C++', mark: 'C++', hue: 6, also: 'cpp plus unreal game' },
  { id: 'c', name: 'C', mark: 'C', hue: 1, also: 'embedded' },
  { id: 'java', name: 'Java', mark: 'JV', hue: 0, also: 'minecraft jvm' },
  { id: 'kotlin', name: 'Kotlin', mark: 'KT', hue: 6, also: 'android jvm' },
  { id: 'swift', name: 'Swift', mark: 'SW', hue: 0, also: 'ios mac apple xcode app' },
  { id: 'php', name: 'PHP', mark: 'PHP', hue: 3, also: 'laravel wordpress web' },
  { id: 'ruby', name: 'Ruby', mark: 'RB', hue: 0, also: 'rails' },
  { id: 'lua', name: 'Lua', mark: 'LUA', hue: 1, also: 'roblox luau rojo love game' },
  { id: 'gdscript', name: 'GDScript', mark: 'GD', hue: 5, also: 'godot game' },
  { id: 'dart', name: 'Dart', mark: 'DT', hue: 5, also: 'flutter app' },
  { id: 'elixir', name: 'Elixir', mark: 'EX', hue: 3, also: 'phoenix erlang' },
  { id: 'zig', name: 'Zig', mark: 'ZIG', hue: 4, also: '' },
  { id: 'shell', name: 'Shell', mark: 'SH', hue: 7, also: 'bash zsh script terminal' },
  { id: 'powershell', name: 'PowerShell', mark: 'PS', hue: 1, also: 'windows script' },
  { id: 'scala', name: 'Scala', mark: 'SC', hue: 0, also: 'jvm' },
  { id: 'objc', name: 'Objective-C', mark: 'OC', hue: 5, also: 'objc ios mac apple' },
];
export const offered = (id: LanguageId | null): Offered | undefined => OFFERED.find((one) => one.id === id);

/** Two rows of these and a bit, with room for "Not sure yet" at the end. */
const FIRST = 8;
/** What to show for these words: names that start with them, then other words for a language. */
export function findLanguages(words: string): Offered[] {
  const typed = words.trim().toLowerCase();
  if (!typed) return OFFERED.slice(0, FIRST);
  const rank = ({ name, also, id }: Offered) => {
    const own = name.toLowerCase();
    if (own === typed || id === typed) return 0;
    if (own.startsWith(typed)) return 1;
    if (`${own} ${id} ${also}`.split(/[\s,]+/).some((word) => word.startsWith(typed))) return 2;
    return own.includes(typed) ? 3 : 9;
  };
  return OFFERED.filter((one) => rank(one) < 9)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, FIRST + 1);
}
/** What's always there without typing, and the chosen one with them when it isn't one of those. */
export function shownWith(chosen: LanguageId | null): Offered[] {
  const first = findLanguages('');
  const own = offered(chosen);
  return !own || first.includes(own) ? first : [...first.slice(0, FIRST - 1), own];
}
