/** Finds the language of a file by its name and loads it the first time it's needed. */
import { LanguageDescription, type LanguageSupport } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { baseName, extensionOf, type ProjectPath } from '../../../../shared';

/** Files the language list doesn't know by name. */
const BY_NAME: Record<string, string> = {
  '.gitignore': 'Properties files',
  '.dockerignore': 'Properties files',
  '.npmrc': 'Properties files',
  '.env': 'Properties files',
  '.editorconfig': 'Properties files',
  '.babelrc': 'JSON',
  '.prettierrc': 'JSON',
  '.eslintrc': 'JSON',
  'package-lock.json': 'JSON',
  makefile: 'CMake',
  rakefile: 'Ruby',
  gemfile: 'Ruby',
  guardfile: 'Ruby',
  vagrantfile: 'Ruby',
  podfile: 'Ruby',
  fastfile: 'Ruby',
};
const BY_EXTENSION: Record<string, string> = {
  mts: 'TypeScript',
  cts: 'TypeScript',
  jsonc: 'JSON',
  json5: 'JSON',
  webmanifest: 'JSON',
  svg: 'XML',
  mdx: 'Markdown',
  zsh: 'Shell',
  bat: 'Shell',
  cmd: 'Shell',
  htm: 'HTML',
  toml: 'TOML',
  inl: 'C++',
  ipp: 'C++',
  tpp: 'C++',
  cppm: 'C++',
  ixx: 'C++',
  ino: 'C++',
  // Mathematica and Octave have the same ending.
  m: 'Objective-C',
  luau: 'Lua',
  phtml: 'PHP',
  rake: 'Ruby',
  ru: 'Ruby',
  gemspec: 'Ruby',
  godot: 'Properties files',
  tscn: 'Properties files',
  tres: 'Properties files',
};

/** Languages that `language-data` doesn't have. */
const OWN = [
  LanguageDescription.of({
    name: 'Elixir',
    extensions: ['ex', 'exs'],
    load: () => import('./modes').then((modes) => modes.elixir()),
  }),
  LanguageDescription.of({
    name: 'Zig',
    extensions: ['zig', 'zon'],
    load: () => import('./modes').then((modes) => modes.zig()),
  }),
  LanguageDescription.of({
    name: 'GDScript',
    extensions: ['gd'],
    load: () => import('./modes').then((modes) => modes.gdscript()),
  }),
];

export function languageOf(path: ProjectPath): LanguageDescription | null {
  const name = baseName(path);
  const extension = extensionOf(path);
  const wanted =
    BY_NAME[name.toLowerCase()] ?? (name.startsWith('.env.') ? 'Properties files' : BY_EXTENSION[extension]);
  if (wanted) return languages.find((l) => l.name === wanted) ?? null;
  const own = extension ? OWN.find((l) => l.extensions.includes(extension)) : undefined;
  if (own) return own;
  return (
    languages.find((l) => l.filename?.test(name)) ??
    (extension ? languages.find((l) => l.extensions.includes(extension)) : undefined) ??
    null
  );
}

export function loadLanguage(path: ProjectPath): Promise<LanguageSupport | null> {
  const found = languageOf(path);
  if (!found) return Promise.resolve(null);
  if (found.support) return Promise.resolve(found.support);
  return found.load().catch((error) => {
    // Code without colors is better than no code.
    console.error(`Couldn't load the colors for ${found.name}`, error);
    return null;
  });
}
/** The language when it's already here, so code that was seen before shows in color right away. */
export const languageNow = (path: ProjectPath): LanguageSupport | null => languageOf(path)?.support ?? null;
