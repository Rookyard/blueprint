/**
 * What a new project can start on: a small program that runs, one test, a README and a `.gitignore`. The
 * files are real ones, in `resources/baseplates/<id>`, so each can be tried by hand. Nothing in here
 * writes anything, and nothing in any of them is ever started by the app.
 */
import type { Baseplate, LanguageId } from '../../shared';

const raw = import.meta.glob('../../../resources/baseplates/**/*', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Which there are, and in which order a language with more than one shows them. */
const KINDS: Array<{ id: string; language: LanguageId; title: string }> = [
  { id: 'typescript-web', language: 'typescript', title: 'Web page' },
  { id: 'typescript-cli', language: 'typescript', title: 'Command line' },
  { id: 'javascript', language: 'javascript', title: 'Command line' },
  { id: 'html', language: 'html', title: 'Web page' },
  { id: 'python', language: 'python', title: 'Command line' },
  { id: 'rust', language: 'rust', title: 'Command line' },
  { id: 'go', language: 'go', title: 'Command line' },
  { id: 'c', language: 'c', title: 'Command line' },
  { id: 'cpp', language: 'cpp', title: 'Command line' },
  { id: 'csharp', language: 'csharp', title: 'Command line' },
  { id: 'java', language: 'java', title: 'Command line' },
  { id: 'kotlin', language: 'kotlin', title: 'Command line' },
  { id: 'swift', language: 'swift', title: 'Command line' },
  { id: 'php', language: 'php', title: 'Command line' },
  { id: 'ruby', language: 'ruby', title: 'Command line' },
  { id: 'lua', language: 'lua', title: 'Command line' },
  { id: 'lua-roblox', language: 'lua', title: 'Roblox place' },
  { id: 'shell', language: 'shell', title: 'Command line' },
  { id: 'dart', language: 'dart', title: 'Command line' },
  { id: 'elixir', language: 'elixir', title: 'Command line' },
  { id: 'zig', language: 'zig', title: 'Command line' },
  { id: 'gdscript', language: 'gdscript', title: 'Godot scene' },
];

const IGNORE = '.gitignore';
/** By baseplate, then by path in the project. Packaging tools like to drop a real `.gitignore`. */
const plates = new Map<string, Record<string, string>>();
for (const [at, text] of Object.entries(raw)) {
  const [id = '', ...rest] = at.slice(at.indexOf('baseplates/') + 'baseplates/'.length).split('/');
  const path = rest.join('/').replace(/^gitignore\.txt$/, IGNORE);
  // A copy of this repository on Windows may have the line endings of Windows. A shell script can't.
  plates.set(id, { ...plates.get(id), [path]: text.replaceAll('\r\n', '\n') });
}

/** Folders first, the way the organizer shows them. */
const inOrder = (a: string, b: string) =>
  Number(b.includes('/')) - Number(a.includes('/')) || a.localeCompare(b, 'en');

export const baseplates = (): Baseplate[] =>
  KINDS.map((kind) => ({ ...kind, files: Object.keys(plates.get(kind.id) ?? {}).sort(inOrder) }));

/** Names that some tool keeps for itself, or that a baseplate already uses for a package. */
const TAKEN = new Set(
  `abstract alloc app-app as async await base become box break case catch class const continue core crate
  default do elixir else enum export extends extern false final fn for go if impl import in is let logger
  loop macro main match mix mod move mut new nil null override package priv proc-macro pub ref return self
  static std struct super switch test this throw trait true try type typeof typescript unsafe unsized use
  var virtual vite vitest void where while with words yield`.split(/\s+/),
);
/** A name every package tool takes: small letters, digits and dashes, and it starts with a letter. */
export function packageName(name: string): string {
  const plain = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '');
  if (!plain) return 'my-app';
  if (!/^[a-z]/.test(plain)) return `app-${plain}`;
  return TAKEN.has(plain) ? `${plain}-app` : plain;
}

/** The files of a baseplate for a project of this name. Null when there's none with this id. */
export function filesOf(id: string, name: string): Record<string, string> | null {
  const files = plates.get(id);
  if (!files) return null;
  const kebab = packageName(name);
  const words: Record<string, string> = {
    title: name.replace(/[\\`*_[\]#]/g, '\\$&'),
    text: name,
    html: name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    kebab,
    snake: kebab.replaceAll('-', '_'),
  };
  return Object.fromEntries(
    Object.entries(files).map(([path, text]) => [
      path,
      text.replace(/__(title|text|html|kebab|snake)__/g, (all, word: string) => words[word] ?? all),
    ]),
  );
}
/** Without a baseplate, a language still says which files don't belong in git. */
export function ignoreFor(id: string, name: string): Record<string, string> | null {
  const text = filesOf(id, name)?.[IGNORE];
  return text === undefined ? null : { [IGNORE]: text };
}
