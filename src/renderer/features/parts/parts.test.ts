import { expect, test } from 'vitest';
import type { Part, SymbolNode, Wire } from '../../../shared';
import {
  askToSplit,
  canGoDeeper,
  codeOf,
  hasBranches,
  indentOf,
  inOrder,
  isWorthIt,
  opensAtFirst,
  ownBox,
  showsMarkup,
  slicesOf,
  usesOf,
  wholeLines,
  wordsFor,
} from './slicing';

const range = (from: number, to: number) => ({
  start: { line: from, column: 2 },
  end: { line: to, column: 3 },
});
const part = (id: string, from: number, to: number, extra: Partial<Part> = {}): Part => ({
  id,
  kind: 'step',
  label: id,
  range: range(from, to),
  children: [],
  uses: [],
  ...extra,
});
const box = (id: string, from: number, to: number, extra: Partial<SymbolNode> = {}): SymbolNode => ({
  id,
  name: id.split(/[#.]/).pop() ?? id,
  kind: 'function',
  path: id.split('#')[0] ?? '',
  range: range(from, to),
  nameRange: range(from, from),
  params: [],
  signature: id,
  exported: false,
  async: false,
  lines: to - from + 1,
  bodyHash: 'x',
  ...extra,
});

test('strips cover every line exactly once, in order', () => {
  const check = (from: number, to: number, parts: Part[]) => {
    const slices = slicesOf(range(from, to), parts);
    const lines = slices.flatMap((s) => Array.from({ length: s.to - s.from + 1 }, (_, i) => s.from + i));
    expect(lines).toEqual(Array.from({ length: to - from + 1 }, (_, i) => from + i));
    return slices;
  };
  const plain = check(8, 20, [part('a', 8, 8), part('b', 10, 12), part('c', 14, 18)]);
  expect(plain.map((s) => s.part?.id)).toEqual(['a', 'b', 'c', undefined]);
  // Two on one line, one that overlaps, one out of order and one that runs past the end.
  check(1, 9, [part('b', 2, 2), part('a', 1, 2), part('c', 2, 5), part('d', 4, 12)]);
  check(3, 3, []);
  check(1, 1, [part('a', 1, 1), part('b', 1, 1)]);
});

test('a part knows the box inside it and the boxes outside it', () => {
  const symbols = Object.fromEntries(
    [box('a.ts#App', 1, 40), box('a.ts#App.finish', 10, 14), box('b.ts#save', 10, 12)].map((b) => [b.id, b]),
  );
  const handler = part('h', 10, 14, { uses: ['a.ts#App.finish', 'b.ts#save', 'b.ts#save', 'gone.ts#x'] });
  expect(ownBox(handler, symbols, 'a.ts')?.name).toBe('finish');
  expect(usesOf(handler, symbols, 'a.ts', 'a.ts#App').map((b) => b.name)).toEqual(['save']);
  // Something small inside a part is neither the part itself nor something it reaches for.
  const wide = part('w', 8, 30, { uses: ['a.ts#App.finish'] });
  expect(ownBox(wide, symbols, 'a.ts')).toBeNull();
  expect(usesOf(wide, symbols, 'a.ts', 'a.ts#App')).toEqual([]);
  // Same lines in another file don't make it the part's own.
  expect(ownBox(part('x', 9, 13, { uses: ['b.ts#save'] }), symbols, 'a.ts')).toBeNull();
  // A function that calls itself doesn't list itself.
  expect(usesOf(part('x', 2, 2, { uses: ['a.ts#App'] }), symbols, 'a.ts', 'a.ts#App')).toEqual([]);
});

test('an open part leaves the names to the parts inside', () => {
  const symbols = { 'b.ts#save': box('b.ts#save', 1, 9), 'b.ts#load': box('b.ts#load', 11, 19) };
  const loop = part('l', 1, 5, {
    uses: ['b.ts#save', 'b.ts#load'],
    children: [part('s', 2, 2, { uses: ['b.ts#save'] })],
  });
  expect(usesOf(loop, symbols, 'a.ts', 'a.ts#x').length).toBe(2);
  expect(usesOf(loop, symbols, 'a.ts', 'a.ts#x', true).map((b) => b.name)).toEqual(['load']);
});

test('going deeper stops at circles, at depth and at plain values', () => {
  const save = box('b.ts#save', 1, 9);
  expect(canGoDeeper(save, ['a.ts#x'])).toBe(true);
  expect(canGoDeeper(save, ['a.ts#x', 'b.ts#save'])).toBe(false);
  expect(canGoDeeper(save, ['1', '2', '3', '4'])).toBe(false);
  expect(canGoDeeper(box('b.ts#KEY', 1, 1, { kind: 'value' }), ['a.ts#x'])).toBe(false);
});

test('decisions, loops and markup show their inside from the start', () => {
  const kid = part('k', 2, 2);
  expect(opensAtFirst(part('a', 1, 3, { kind: 'loop', children: [kid] }), 0)).toBe(true);
  expect(opensAtFirst(part('a', 1, 3, { kind: 'loop', children: [kid] }), 3)).toBe(false);
  expect(opensAtFirst(part('a', 1, 3, { kind: 'handler', children: [kid] }), 0)).toBe(false);
  expect(opensAtFirst(part('a', 1, 3, { kind: 'choice' }), 0)).toBe(false);
  const shown = part('o', 1, 3, { kind: 'output', children: [part('m', 2, 2, { kind: 'markup' })] });
  expect(showsMarkup(shown)).toBe(true);
  expect(showsMarkup(part('o', 1, 3, { kind: 'output' }))).toBe(false);
});

test('tells the ways a choice can go from the steps of a single if', () => {
  const way = (label: string, children: Part[] = []) =>
    part(label, 2, 2, { kind: 'choice', label, children });
  const fork = way('Depending on whether it is strong', [way('If it is strong'), way('Otherwise')]);
  expect(hasBranches(fork)).toBe(true);
  expect(hasBranches(way('If it is late', [part('a', 2, 2), part('b', 3, 3)]))).toBe(false);
  expect(hasBranches(way('If it is late', [way('If it rains'), way('If it snows')]))).toBe(false);
  expect(hasBranches(way('Otherwise', [way('x'), way('y')]), true)).toBe(false);
});

test('a name and a sentence never say the same thing twice', () => {
  const own = box('a.ts#countToday', 1, 3);
  const p = (label: string) => part('p', 1, 3, { label });
  expect(wordsFor(p('Count today'), own, true)).toEqual({
    name: 'countToday',
    label: undefined,
    nameFirst: true,
  });
  expect(wordsFor(p('How many so far'), own, true)).toMatchObject({
    name: 'countToday',
    label: 'How many so far',
  });
  expect(wordsFor(p('Count today'), own, false)).toMatchObject({ name: undefined, label: 'Count today' });
  expect(wordsFor(p('Save it'), null, true)).toEqual({ label: 'Save it', nameFirst: false });
});

test('members sit side by side, steps follow each other', () => {
  const member = part('m', 1, 2, { kind: 'member' });
  expect(inOrder({ kind: 'function' }, [part('a', 1, 1)])).toBe(true);
  expect(inOrder({ kind: 'class' }, [member])).toBe(false);
  expect(inOrder({ kind: 'function' }, [member])).toBe(false);
});

test('suggests taking apart only what is long or busy', () => {
  const wires = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ to: `x#${i}`, kind: 'calls' }) as unknown as Wire);
  expect(isWorthIt(box('a.ts#a', 1, 5), [])).toBe(false);
  expect(isWorthIt(box('a.ts#a', 1, 30), [])).toBe(true);
  expect(isWorthIt(box('a.ts#a', 1, 14), wires(5))).toBe(true);
  expect(isWorthIt(box('a.ts#a', 1, 14), wires(2))).toBe(false);
  expect(isWorthIt(box('a.ts#a', 1, 90, { kind: 'type' }), [])).toBe(false);
});

test('the code of a part comes without its indent, and the request names the place', () => {
  expect(codeOf('a\n    b {\n\n      c\n    }\nd', wholeLines(range(2, 5)))).toBe('b {\n\n  c\n}');
  expect(indentOf('a\n    b {\n\n      c\n    }\nd', range(2, 5))).toBe(4);
  expect(indentOf('\tb\n\t\tc', range(1, 2), 4)).toBe(4);
  const ask = askToSplit(part('Save the brew', 4, 9), {
    name: 'App',
    kind: 'component',
    path: 'src/App.tsx',
  });
  expect(ask).toContain('App in src/App.tsx');
  expect(ask).toContain('lines 4 to 9');
});
