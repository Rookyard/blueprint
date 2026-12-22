import { describe, expect, it } from 'vitest';
import type { SymbolNode } from '../../shared';
import { indexOf, readQuery, searchCommands } from './search';

const symbol = (path: string, name: string): SymbolNode =>
  ({ id: `${path}#${name}`, name, path, kind: 'function' }) as SymbolNode;
const names = (found: ReturnType<ReturnType<typeof indexOf>['search']>) =>
  found.map((f) => (f.kind === 'file' ? f.path : f.symbolId));

describe('finding files and functions', () => {
  const paths = [
    'src/lib/steep.ts',
    'src/lib/steep.test.ts',
    'src/components/TimerDial.tsx',
    'src/components/TeaShelf.tsx',
    'docs/steeping.md',
    'package.json',
  ];
  const index = indexOf(paths, [
    symbol('src/lib/steep.ts', 'steepSeconds'),
    symbol('src/components/TimerDial.tsx', 'TimerDial'),
  ]);

  it('puts the exact name first and finds functions next to files', () => {
    expect(names(index.search('steep.ts', []))[0]).toBe('src/lib/steep.ts');
    expect(names(index.search('steepsec', []))[0]).toBe('src/lib/steep.ts#steepSeconds');
  });
  it('understands initials', () => {
    expect(names(index.search('td', [])).slice(0, 2)).toContain('src/components/TimerDial.tsx');
  });
  it('matches folders, with either slash', () => {
    expect(names(index.search('comp/tea', []))[0]).toBe('src/components/TeaShelf.tsx');
    expect(names(index.search('comp\\tea', []))[0]).toBe('src/components/TeaShelf.tsx');
  });
  it('prefers what was open lately when matches are close', () => {
    const twins = indexOf(['a/index.ts', 'b/index.ts', 'c/index.ts'], []);
    expect(names(twins.search('index', ['c/index.ts']))[0]).toBe('c/index.ts');
  });
  it('marks the letters that matched, in the name or in the folder', () => {
    const [found] = index.search('comp/tea', []);
    expect(found?.folder.hits.map((i) => found.folder.text[i]).join('')).toContain('comp');
    expect(found?.name.hits.map((i) => found.name.text[i]?.toLowerCase()).join('')).toBe('tea');
  });
  it('survives anything someone might type', () => {
    for (const text of ['', '   ', '((', '[a-', '\\', '😀', 'x'.repeat(400)]) {
      expect(() => index.search(text, [])).not.toThrow();
    }
  });
  it('is quick with 20,000 files and 40,000 functions', () => {
    const many = Array.from(
      { length: 20_000 },
      (_, i) => `src/area${i % 80}/part${i % 700}/fileNumber${i}.ts`,
    );
    const functions = Array.from({ length: 40_000 }, (_, i) =>
      symbol(many[i % 20_000] ?? '', `makeThing${i}`),
    );
    const big = indexOf(many, functions);
    // The best of a few rounds, because the computer running this may be busy with other things.
    const rounds = Array.from({ length: 5 }, () => {
      const start = performance.now();
      for (const text of ['f', 'fi', 'file12', 'mkth', 'area7/part', 'zzzz'])
        big.search(text, many.slice(0, 20));
      return (performance.now() - start) / 6;
    });
    expect(Math.min(...rounds)).toBeLessThan(60);
  });
});

describe('reading what was typed', () => {
  it('knows the four kinds of question', () => {
    expect(readQuery('steep')).toEqual({ mode: 'anything', text: 'steep', line: null });
    expect(readQuery('> close')).toEqual({ mode: 'command', text: 'close' });
    expect(readQuery('@cup')).toEqual({ mode: 'inFile', text: 'cup' });
    expect(readQuery(':12')).toEqual({ mode: 'line', line: 12, column: 0 });
    expect(readQuery(':12:5')).toEqual({ mode: 'line', line: 12, column: 4 });
    expect(readQuery(':')).toEqual({ mode: 'line', line: null, column: 0 });
    expect(readQuery(':-3')).toMatchObject({ mode: 'line', line: null });
  });
  it('takes a file and a line together, the way errors print them', () => {
    expect(readQuery('src/steep.ts:12:3')).toEqual({ mode: 'anything', text: 'src/steep.ts', line: 12 });
  });
});

it('finds commands by title, then by group', () => {
  const commands = [
    { id: 'a', title: 'Close tab', group: 'Tabs', run() {} },
    { id: 'b', title: 'Zoom in', group: 'View', run() {} },
  ];
  expect(searchCommands('clo', commands, []).map((f) => f.command.id)).toEqual(['a']);
  expect(searchCommands('view', commands, []).map((f) => f.command.id)).toEqual(['b']);
  expect(searchCommands('', commands, [])).toHaveLength(2);
});
