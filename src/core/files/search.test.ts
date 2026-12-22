import { describe, expect, it } from 'vitest';
import { AppError, type SearchQuery } from '../../shared';
import { openMemoryProject } from '../testing/project';
import { finderFor, hitsIn, pathFilter } from './search';

const hits = (text: string, query: SearchQuery) => [...hitsIn('a.ts', text, finderFor(query))];
const found = (text: string, query: SearchQuery) =>
  hits(text, query).map(
    (h) => `${h.range.start.line}:${h.range.start.column}-${h.range.end.line}:${h.range.end.column}`,
  );

describe('finding', () => {
  it('finds plain text, whatever signs are in it', () => {
    expect(found('a.b(c)\nA.B(C)', { text: 'a.b(c)' })).toEqual(['1:0-1:6', '2:0-2:6']);
    expect(found('a.b(c)\nA.B(C)', { text: 'a.b(c)', caseSensitive: true })).toEqual(['1:0-1:6']);
    expect(found('x-y x/y', { text: 'x-y' })).toEqual(['1:0-1:3']);
  });
  it('finds whole words in any alphabet', () => {
    expect(found('tea teapot tea_leaf $tea tea', { text: 'tea', wholeWord: true })).toEqual([
      '1:0-1:3',
      '1:21-1:24',
      '1:25-1:28',
    ]);
    expect(found('thé théière', { text: 'thé', wholeWord: true })).toEqual(['1:0-1:3']);
    expect(found('foo() foo()x', { text: 'foo()', wholeWord: true })).toEqual(['1:0-1:5']);
  });
  it('keeps a pattern on one line unless it asks for more', () => {
    expect(found('a \n b', { text: 'a\\s+', regex: true })).toEqual(['1:0-1:2']);
    expect(found('a\nb', { text: 'a\\nb', regex: true })).toEqual(['1:0-2:1']);
    expect(found('a\r\nb'.replace('\r', ''), { text: 'a\nb' })).toEqual(['1:0-2:1']);
    expect(found('one\ntwo\n', { text: '^t.*$', regex: true })).toEqual(['2:0-2:3']);
  });
  it('is not caught in patterns that match nothing', () => {
    expect(found('abc', { text: 'x*', regex: true })).toEqual([]);
    expect(found('axxb', { text: 'x*', regex: true })).toEqual(['1:1-1:3']);
  });
  it('takes patterns that are loose about Unicode, and explains unfinished ones', () => {
    expect(found('a-b', { text: '[\\w\\-]+', regex: true })).toEqual(['1:0-1:3']);
    expect(() => finderFor({ text: '(', regex: true })).toThrow(AppError);
  });
  it('cuts long lines around the match and says where', () => {
    const [hit] = hits(`${'x'.repeat(1000)}needle${'y'.repeat(1000)}`, { text: 'needle' });
    expect(hit?.line).toHaveLength(300);
    expect(hit?.line.slice(1000 - (hit.from ?? 0)).startsWith('needle')).toBe(true);
    expect(hit?.range.start).toEqual({ line: 1, column: 1000 });
  });
  it('works out replacements', () => {
    const becomes = (text: string, query: SearchQuery) => hits(text, query).map((h) => h.becomes);
    expect(becomes('a1 b2', { text: '(\\w)(\\d)', regex: true, replacement: '$2$1$$$&' })).toEqual([
      '1a$a1',
      '2b$b2',
    ]);
    expect(becomes('ab', { text: '(?<x>a)', regex: true, replacement: '$<x>\\n$9' })).toEqual(['a\n$9']);
    expect(becomes('a', { text: 'a', replacement: '$1' })).toEqual(['$1']);
    expect(becomes('a', { text: 'a' })).toEqual([undefined]);
  });
  it('includes and excludes the way .gitignore reads', () => {
    const pick = (include?: string, exclude?: string) =>
      ['src/a.ts', 'src/a.tsx', 'src/deep/b.ts', 'docs/a.md', 'b.ts'].filter(pathFilter(include, exclude));
    expect(pick('*.ts')).toEqual(['src/a.ts', 'src/deep/b.ts', 'b.ts']);
    expect(pick('src')).toEqual(['src/a.ts', 'src/a.tsx', 'src/deep/b.ts']);
    expect(pick('./src/*.{ts,tsx}, docs')).toEqual(['src/a.ts', 'src/a.tsx', 'docs/a.md']);
    expect(pick('src\\deep')).toEqual(['src/deep/b.ts']);
    expect(pick('', 'deep, *.md')).toEqual(['src/a.ts', 'src/a.tsx', 'b.ts']);
  });
});

describe('searching a project', () => {
  it('looks through every kind of text, in order, up to a limit', async () => {
    const { project, folder } = await openMemoryProject({
      'b.ts': 'tea\r\ntea',
      'a/z.ts': 'tea',
      '.gitignore': 'dist',
      'dist/x.js': 'tea',
    });
    await folder.write('wide.txt', Uint8Array.from([0xff, 0xfe, 116, 0, 101, 0, 97, 0]));
    await folder.write('picture.png', Uint8Array.from([0, 116, 101, 97]));
    const all = await project.files.search({ text: 'tea' });
    expect(all.hits.map((h) => `${h.path}:${h.range.start.line}`)).toEqual([
      'a/z.ts:1',
      'b.ts:1',
      'b.ts:2',
      'wide.txt:1',
    ]);
    expect(all.more).toBe(false);
    expect(await project.files.search({ text: 'tea', limit: 2 })).toMatchObject({ more: true });
    expect(await project.files.search({ text: '' })).toEqual({ hits: [], more: false });
  });
  it('sees files that came in after the last search', async () => {
    const { project, folder } = await openMemoryProject({ 'a.ts': 'tea' });
    await project.files.search({ text: 'tea' });
    await folder.write('b.ts', new TextEncoder().encode('tea'));
    await project.changed([{ path: 'b.ts', type: 'added', kind: 'file', actor: { kind: 'outside' } }]);
    expect((await project.files.search({ text: 'tea' })).hits).toHaveLength(2);
  });
  it('ends an older search when a newer one starts', async () => {
    const many = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`${i}.ts`, 'tea '.repeat(50)]));
    const { project } = await openMemoryProject(many);
    const older = project.files.search({ text: 't' }).catch((error) => error.code);
    const newer = await project.files.search({ text: 'tea', limit: 5 });
    expect(await older).toBe('search-replaced');
    expect(newer.hits).toHaveLength(5);
  });
  it('replaces only the chosen places, as one moment, keeping line endings', async () => {
    const { project, folder } = await openMemoryProject({
      'a.ts': 'tea\r\ntea tea\r\n',
      'b.ts': 'tea\n',
      'c.ts': 'tea',
    });
    const query = { text: 'tea', replacement: 'coffee' };
    const { hits } = await project.files.search(query);
    expect(hits[0]).toMatchObject({ becomes: 'coffee' });
    await folder.write('c.ts', new TextEncoder().encode('someone else was here: tea'));
    const result = await project.files.replace({
      query,
      places: [
        { path: 'a.ts', starts: [hits[0]!.range.start, hits[2]!.range.start] },
        { path: 'b.ts', starts: [{ line: 1, column: 0 }] },
        { path: 'c.ts', starts: [{ line: 1, column: 0 }] },
      ],
    });
    expect(result).toEqual({
      replaced: 3,
      files: ['a.ts', 'b.ts'],
      skipped: [{ path: 'c.ts', reason: 'It changed since the search.' }],
    });
    expect(new TextDecoder().decode((await folder.read('a.ts')) ?? undefined)).toBe(
      'coffee\r\ntea coffee\r\n',
    );
    const { moments } = await project.history.list({});
    expect(moments[0]?.files.map((f) => f.path)).toEqual(['a.ts', 'b.ts']);
    // What someone else did to c.ts in between is on the timeline as theirs.
    expect(moments.map((m) => m.actor.kind)).toEqual(['you', 'outside', 'app']);
  });
});
