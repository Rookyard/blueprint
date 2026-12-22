/** Which files Blueprint reads, and in what language. */
import type { LanguageId } from '../../shared';
import { baseName, extensionOf } from '../../shared';

/** Vue and Svelte files hold a script, which is what is read of them. */
const TS = new Set(['ts', 'tsx', 'mts', 'cts', 'vue', 'svelte']);
const JS = new Set(['js', 'jsx', 'mjs', 'cjs']);

export function languageOf(path: string): LanguageId {
  const ext = extensionOf(path);
  if (TS.has(ext)) return 'typescript';
  if (JS.has(ext)) return 'javascript';
  if (ext === 'py' || ext === 'pyi' || ext === 'pyw') return 'python';
  return ext === 'go' || ext === 'java' || ext === 'swift' ? ext : 'other';
}
/** The files whose settings say how others are read, besides what TypeScript has. */
export const isGoSettings = (path: string) => baseName(path) === 'go.mod';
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
  '__pycache__',
  '.venv',
  'venv',
  '.tox',
  '.mypy_cache',
  '.pytest_cache',
  'site-packages',
  '.eggs',
  '.build',
  '.swiftpm',
  'DerivedData',
  'Pods',
  'Carthage',
]);
/** Left out only at the top of a project or a package, because people also use these as real names. */
const MADE_AT_TOP = new Set(['dist', 'build', 'out', 'target', 'vendor', '.idea', '.vscode']);

export function isMadeByTools(path: string): boolean {
  const folders = path.split('/').slice(0, -1);
  if (folders.some((folder) => MADE_BY_TOOLS.has(folder))) return true;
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
