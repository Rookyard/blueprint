import { expect, test } from 'vitest';
import { sizeFor, wordsOf } from './ShuffleText';

const split = (text: string) => wordsOf(text).map((word) => word.letters.map((letter) => letter.text));

test('words come apart into letters people would count', () => {
  expect(split('Hi, Zoë 🚲')).toEqual([['H', 'i', ','], ['Z', 'o', 'ë'], ['🚲']]);
  expect(split('Hi, 👩🏽‍💻')).toEqual([['H', 'i', ','], ['👩🏽‍💻']]);
  const orders = wordsOf('One two').flatMap((word) => word.letters.map((letter) => letter.order));
  expect(orders).toEqual([0, 1, 2, 3, 4, 5]);
});

test('scripts whose letters join stay whole and in their own order', () => {
  expect(split('Hello, محمد علي')).toEqual([[...'Hello,'], ['محمد علي']]);
  expect(split('Hello, आरव')).toEqual([[...'Hello,'], ['आरव']]);
});

test('a double name stays whole, unless it is so long that it has to break after its dash', () => {
  const parts = (text: string) => wordsOf(text).map((w) => [w.letters.map((l) => l.text).join(''), w.space]);
  expect(parts('Anna-Maria K')).toEqual([
    ['Anna-Maria', true],
    ['K', true],
  ]);
  expect(parts('Maximiliane-Henriette K')).toEqual([
    ['Maximiliane-', false],
    ['Henriette', true],
    ['K', true],
  ]);
});

test('longer lines are set smaller', () => {
  expect(sizeFor('Bonjour, Sam')).toBe('big');
  expect(sizeFor("It's always time to make something, Sam")).toBe('middle');
  expect(sizeFor("Naming things is hard, Sam. You've got a good one.")).toBe('small');
});
