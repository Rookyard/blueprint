import { expect, test } from 'vitest';
import { hunksBetween, kindOf, putBack } from './hunks';

const apply = (text: string, { from, to, insert }: { from: number; to: number; insert: string }) =>
  text.slice(0, from) + insert + text.slice(to);

test('says which lines are new, other or gone', () => {
  const hunks = hunksBetween('a\nb\nc\nd\n', 'a\nB\nc\nnew\nd\n')!;
  expect(hunks).toEqual([
    { line: 2, count: 1, old: ['b'], oldLine: 2 },
    { line: 4, count: 1, old: [], oldLine: 4 },
  ]);
  expect(hunks.map(kindOf)).toEqual(['changed', 'added']);
  const [gone] = hunksBetween('a\nb\nc', 'a\nc')!;
  expect(gone).toEqual({ line: 2, count: 0, old: ['b'], oldLine: 2 });
  expect(kindOf(gone!)).toBe('removed');
});

test('putting every difference back gives the old text, wherever it is', () => {
  const texts = [
    '',
    'a',
    'a\n',
    'a\nb',
    'b\na\n',
    'a\nb\nc\n',
    'x\na\nb\nc',
    '\n\na\n\n',
    'c\nb\na',
    'a\nx\nc\ny\n',
    'b',
  ];
  for (const before of texts) {
    for (const now of texts) {
      let text = now;
      for (let round = 0; round < 20; round++) {
        const [first] = hunksBetween(before, text)!;
        if (!first) break;
        text = apply(text, putBack(text, first));
      }
      expect(text, JSON.stringify({ before, now })).toBe(before);
    }
  }
});

test('gives up on texts that have nothing in common, instead of keeping someone waiting', () => {
  const many = (word: string) => Array.from({ length: 5000 }, (_, i) => `${word} ${i}`).join('\n');
  expect(hunksBetween(many('a'), many('b'))).toBeNull();
});
