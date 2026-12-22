/** What the docs point at exists: files, pictures, headings, npm commands and folders in the code. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../../package.json';

const root = path.resolve(import.meta.dirname, '../..');
const inRoot = (file: string) => path.join(root, file);
const pages = [
  ...readdirSync(root).filter((name) => name.endsWith('.md')),
  ...readdirSync(inRoot('docs'))
    .filter((name) => name.endsWith('.md'))
    .map((name) => `docs/${name}`),
  '.github/pull_request_template.md',
];
const read = (file: string) => readFileSync(inRoot(file), 'utf8').replaceAll('\r\n', '\n');
/** Without comments, and without blocks of code when only prose counts. */
const plain = (text: string) => text.replace(/<!--[\s\S]*?-->/g, '');
const prose = (text: string) => plain(text).replace(/^```[\s\S]*?^```/gm, '');

/** The name GitHub gives a heading in the address. */
const anchor = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replaceAll(' ', '-');
const anchorsOf = (text: string) =>
  new Set([
    ...[...prose(text).matchAll(/^#{1,6} (.+)$/gm)].map((m) => anchor(m[1] ?? '')),
    ...[...text.matchAll(/<a id="([^"]+)"/g)].map((m) => m[1] ?? ''),
  ]);

/** Everything a page points at that isn't on the web. */
function pointsAt(text: string): string[] {
  const words = prose(text).replace(/`[^`\n]*`/g, '');
  return [
    ...[...words.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] ?? ''),
    ...[...words.matchAll(/(?:src|srcset|href)="([^"]+)"/g)].map((m) => m[1] ?? ''),
  ].filter((to) => !/^(https?|mailto):/.test(to));
}
/** Names are the same on every system only when capitals count, and they don't on Windows or a Mac. */
function isThere(file: string): boolean {
  const relative = path.relative(root, file);
  let at = root;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    if (!existsSync(at) || !readdirSync(at).includes(part)) return false;
    at = path.join(at, part);
  }
  return true;
}

describe.each(pages)('%s', (page) => {
  const text = read(page);

  it('links to files, pictures and headings that exist', () => {
    const broken = pointsAt(text).filter((to) => {
      const [file = '', heading] = to.split('#');
      const target = file ? path.resolve(path.dirname(inRoot(page)), decodeURI(file)) : inRoot(page);
      if (!isThere(target)) return true;
      if (heading === undefined || !target.endsWith('.md')) return false;
      return !anchorsOf(readFileSync(target, 'utf8')).has(heading);
    });
    expect(broken).toEqual([]);
  });

  it('names npm commands and scripts that exist', () => {
    const scripts = Object.keys(config.scripts);
    const commands = [...plain(text).matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1] ?? '');
    const files = [...plain(text).matchAll(/node (scripts\/[\w/.-]+)/g)].map((m) => m[1] ?? '');
    expect(commands.filter((name) => !scripts.includes(name))).toEqual([]);
    expect(files.filter((file) => !isThere(inRoot(file)))).toEqual([]);
  });

  it('names places in the code that exist', () => {
    const places = [
      ...prose(text).matchAll(/`((?:src|scripts|tests|packaging|resources|docs|\.github)\/[\w/.@-]*)`/g),
    ];
    expect(places.map((m) => m[1] ?? '').filter((place) => !isThere(inRoot(place)))).toEqual([]);
  });

  it('describes every picture for people who hear it', () => {
    const silent = [...prose(text).matchAll(/<img (?![^>]*\balt="[^"]{10,}")[^>]*>|!\[\]\([^)]*\)/g)];
    expect(silent.map((m) => m[0])).toEqual([]);
  });
});
