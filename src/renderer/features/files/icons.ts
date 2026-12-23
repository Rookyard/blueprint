/** One small set of drawings for files: what a file is for, not which program made it. */
import {
  Archive,
  BracketsCurly,
  BracketsSquare,
  Code,
  Database,
  File,
  FilePdf,
  FilmStrip,
  Flask,
  GitBranch,
  Hash,
  type Icon,
  type IconProps,
  Image,
  Key,
  Lock,
  MusicNote,
  Package,
  SlidersHorizontal,
  Table,
  TerminalWindow,
  TextAa,
  TextAlignLeft,
} from '@phosphor-icons/react';
import { createElement } from 'react';
import { baseName, extensionOf, type ProjectPath } from '../../../shared';

/** What a file is for. Also how "By what they are" groups the files that aren't code. */
export type FileKind =
  | 'screen'
  | 'code'
  | 'script'
  | 'test'
  | 'style'
  | 'markup'
  | 'data'
  | 'setup'
  | 'package'
  | 'lock'
  | 'secret'
  | 'git'
  | 'words'
  | 'table'
  | 'picture'
  | 'sound'
  | 'video'
  | 'font'
  | 'archive'
  | 'pdf'
  | 'shell'
  | 'database'
  | 'other';

const looks: Record<FileKind, { icon: Icon; tint: string }> = {
  screen: { icon: Code, tint: 'var(--box-component-text)' },
  code: { icon: BracketsCurly, tint: 'var(--box-function-text)' },
  script: { icon: BracketsCurly, tint: 'var(--box-class-text)' },
  test: { icon: Flask, tint: 'var(--box-class-text)' },
  style: { icon: Hash, tint: 'var(--box-value-text)' },
  markup: { icon: Code, tint: 'var(--box-component-text)' },
  data: { icon: BracketsSquare, tint: 'var(--box-value-text)' },
  setup: { icon: SlidersHorizontal, tint: 'var(--box-file-text)' },
  package: { icon: Package, tint: 'var(--box-value-text)' },
  lock: { icon: Lock, tint: 'var(--box-file-text)' },
  secret: { icon: Key, tint: 'var(--box-value-text)' },
  git: { icon: GitBranch, tint: 'var(--box-file-text)' },
  words: { icon: TextAlignLeft, tint: 'var(--box-file-text)' },
  table: { icon: Table, tint: 'var(--box-class-text)' },
  picture: { icon: Image, tint: 'var(--box-hook-text)' },
  sound: { icon: MusicNote, tint: 'var(--box-hook-text)' },
  video: { icon: FilmStrip, tint: 'var(--box-hook-text)' },
  font: { icon: TextAa, tint: 'var(--box-hook-text)' },
  archive: { icon: Archive, tint: 'var(--box-file-text)' },
  pdf: { icon: FilePdf, tint: 'var(--box-component-text)' },
  shell: { icon: TerminalWindow, tint: 'var(--box-file-text)' },
  database: { icon: Database, tint: 'var(--box-class-text)' },
  other: { icon: File, tint: 'var(--box-file-text)' },
};

const byExtension = new Map<string, FileKind>();
const teach = (kind: FileKind, extensions: string) => {
  for (const extension of extensions.split(' ')) byExtension.set(extension, kind);
};
teach('screen', 'tsx jsx vue svelte astro razor cshtml xaml erb ejs hbs liquid twig blade njk pug');
teach('code', 'ts mts cts js mjs cjs');
teach(
  'script',
  'py pyi go rs java kt kts swift c h cc cpp cxx c++ hpp hh hxx h++ inl ipp tpp cppm ixx ino cs fs vb rb rake ru php phtml lua luau dart scala clj ex exs erl hs ml r jl zig nim pl m mm sol gd wgsl glsl hlsl vert frag',
);
teach('style', 'css scss sass less styl pcss');
teach('markup', 'html htm xhtml xml');
teach('data', 'json json5 jsonc ndjson jsonl geojson graphql gql proto');
teach('markup', 'heex eex leex');
teach(
  'setup',
  'godot import tres zon yaml yml toml ini cfg conf config properties editorconfig csproj sln slnx gradle cmake',
);
teach('lock', 'lock');
teach('secret', 'pem crt cer pub pfx p12');
teach('words', 'md mdx markdown txt rst adoc org tex log rtf doc docx');
teach('table', 'csv tsv xls xlsx parquet');
teach('picture', 'png jpg jpeg gif webp avif bmp ico icns tif tiff svg heic psd ai fig sketch');
teach('sound', 'mp3 wav ogg flac m4a aac mid midi');
teach('video', 'mp4 mov webm mkv avi m4v');
teach('font', 'ttf otf woff woff2 eot');
teach('archive', 'zip gz tgz tar 7z rar bz2 xz jar nupkg');
teach('pdf', 'pdf');
teach('shell', 'sh bash zsh fish ps1 psm1 bat cmd');
teach('database', 'sql sqlite sqlite3 db prisma');

const byName: Record<string, FileKind> = {
  'package.json': 'package',
  'cargo.toml': 'package',
  'pubspec.yaml': 'package',
  'mix.exs': 'package',
  'build.zig.zon': 'package',
  'mix.lock': 'lock',
  'project.godot': 'package',
  'pyproject.toml': 'package',
  'go.mod': 'package',
  'package.swift': 'package',
  gemfile: 'package',
  rakefile: 'script',
  'composer.json': 'package',
  'requirements.txt': 'package',
  'package-lock.json': 'lock',
  'pnpm-lock.yaml': 'lock',
  'go.sum': 'lock',
  'bun.lockb': 'lock',
  dockerfile: 'setup',
  makefile: 'setup',
  license: 'words',
  licence: 'words',
  readme: 'words',
};
/** Data files whose name says they set something up. */
const setsUp =
  /^(\.|(ts|js)config\b|(vite|vitest|webpack|rollup|babel|jest|eslint|prettier|postcss|tailwind|next|nuxt|svelte|astro|playwright|biome|turbo|nx|lerna|deno|bunfig|electron[\w.-]*|drizzle|knip|tsup)\b)/;
const setsUpExtensions = new Set(['', 'json', 'jsonc', 'json5', 'js', 'cjs', 'mjs', 'ts', 'mts', 'cts']);

export function fileKind(path: ProjectPath): FileKind {
  const name = baseName(path).toLowerCase();
  const known = Object.hasOwn(byName, name) ? byName[name] : undefined;
  if (known) return known;
  if (/^\.env(\.|$)/.test(name)) return 'secret';
  if (/^\.git/.test(name)) return 'git';
  if (/[._-](test|spec)\.[a-z]+$/.test(name) || /^test_.+\.py$/.test(name)) return 'test';
  const extension = extensionOf(name);
  if (setsUp.test(name) && (setsUpExtensions.has(extension) || !byExtension.has(extension))) return 'setup';
  return byExtension.get(extension) ?? 'other';
}

const tinted = Object.fromEntries(
  Object.entries(looks).map(([kind, { icon, tint }]) => [
    kind,
    (props: IconProps) => createElement(icon, { color: tint, ...props }),
  ]),
) as unknown as Record<FileKind, Icon>;
/** An icon that already has its color. Pass `color` to use another one. */
export const iconForKind = (kind: FileKind): Icon => tinted[kind];
