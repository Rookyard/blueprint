/** Which files Blueprint reads, and in what language. What each language is, is in `table.ts`. */
import type { LanguageId } from '../../shared';
import { baseName, extensionOf } from '../../shared';
import type { Language } from './language';
import { LANGUAGES } from './table';

interface Found {
  byId: Map<LanguageId, Language>;
  byEnding: Map<string, Language>;
  byName: Map<string, Language>;
  taken: Map<string, Language[]>;
  made: Set<string>;
  madePaths: RegExp[];
}
/** Put together the first time it's asked for, because the languages themselves use this file. */
let found: Found | undefined;
function table(): Found {
  if (found) return found;
  const next: Found = {
    byId: new Map(LANGUAGES.map((language) => [language.id, language])),
    byEnding: new Map(LANGUAGES.flatMap((language) => language.endings.map((ending) => [ending, language]))),
    byName: new Map(LANGUAGES.flatMap((language) => (language.names ?? []).map((name) => [name, language]))),
    taken: new Map(),
    made: new Set(LANGUAGES.flatMap((language) => language.made?.folders ?? [])),
    madePaths: LANGUAGES.flatMap((language) => language.made?.path ?? []),
  };
  for (const language of LANGUAGES) {
    for (const ending of language.takes?.endings ?? []) {
      next.taken.set(ending, [...(next.taken.get(ending) ?? []), language]);
    }
  }
  found = next;
  return next;
}

export const languageCalled = (id: LanguageId): Language | undefined => table().byId.get(id);

/** With its text, a file can turn out to be something else than its name says. */
export function languageFor(path: string, text?: string): Language | undefined {
  const { byName, byEnding, taken } = table();
  const ending = extensionOf(path);
  if (text !== undefined) {
    const other = taken.get(ending)?.find((language) => language.takes?.when.test(text));
    if (other) return other;
  }
  return byName.get(baseName(path)) ?? byEnding.get(ending);
}
/** What's in this file can make it another language than its name says. */
export const isTakenByText = (path: string) => table().taken.has(extensionOf(path));
export const languageOf = (path: string, text?: string): LanguageId => languageFor(path, text)?.id ?? 'other';

/** The files whose settings say how others are read, besides what TypeScript has. */
export const isLanguageSettings = (path: string) =>
  LANGUAGES.some((language) => language.settings?.test(path) === true);
export const isScript = (path: string) => {
  const language = languageOf(path);
  return language === 'typescript' || language === 'javascript';
};
export const isDeclarationFile = (path: string) => /\.d\.([a-z]+\.)?[mc]?ts$/.test(path);

/** Folders that hold what a tool made or what someone else wrote. */
const MADE_BY_TOOLS = new Set([
  'node_modules',
  'bower_components',
  'jspm_packages',
  '.git',
  '.hg',
  '.svn',
  '.next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.parcel-cache',
  '.vercel',
  '.yarn',
  '.pnpm-store',
  'coverage',
]);
/** Left out only at the top of a project or a package, because people also use these as real names. */
const MADE_AT_TOP = new Set(['dist', 'build', 'out', 'target', 'vendor', '.idea', '.vscode']);

export function isMadeByTools(path: string): boolean {
  const folders = path.split('/').slice(0, -1);
  const { made, madePaths } = table();
  if (folders.some((folder) => MADE_BY_TOOLS.has(folder) || made.has(folder))) return true;
  if (madePaths.some((made) => made.test(path))) return true;
  if (folders[0] && MADE_AT_TOP.has(folders[0])) return true;
  if (['packages', 'apps', 'libs'].includes(folders[0] ?? '') && MADE_AT_TOP.has(folders[2] ?? ''))
    return true;
  // Libraries that were copied into a project, and what a tool built beside its source.
  if (/(^|\/)(third[_-]?party|3rdparty)\/|(^|\/)(static|public|assets|js|www)\/(.+\/)?vendor\//i.test(path))
    return true;
  if (/(^|\/)dist\//.test(path) && isScript(path)) return true;
  return /\.min\.[cm]?js$|[-.]bundle\.js$|\.chunk\.js$|\.(umd|esm-browser|esm-bundler)(\.\w+)?\.[cm]?js$|\.global\.prod\.js$|^(jquery|bootstrap|angular|react|vue|d3|three|lodash|moment|backbone|underscore|modernizr|socket\.io)[.-]v?\d[\d.]*(\.slim)?\.js$/i.test(
    baseName(path),
  );
}

const MOST_BYTES = 1_000_000;

/** Why a file is listed but not read. Undefined when it can be read. */
export function tooMuch(text: string): string | undefined {
  if (text.length > MOST_BYTES) return 'This file is too big to take apart.';
  if (text.length > 20_000) {
    let longest = 0;
    let from = 0;
    for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', from)) {
      longest = Math.max(longest, at - from);
      from = at + 1;
    }
    longest = Math.max(longest, text.length - from);
    if (longest > 15_000 && longest > text.length * 0.3) {
      return 'This file looks like it was made by a tool, so its insides are left out.';
    }
  }
  return undefined;
}
