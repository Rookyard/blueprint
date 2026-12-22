import { expect, it } from 'vitest';
import { piecesOf } from './typeset';

const texts = (line: string) => piecesOf(line).map((p) => p.text);

it('moves letters on their own and leaves the spaces', () => {
  expect(texts('Hi, Zoë')).toEqual(['H', 'i', ',', 'Z', 'o', 'ë']);
  expect(piecesOf('a !').map((p) => p.shuffles)).toEqual([true, false]);
});
it('keeps an emoji whole and never shuffles it', () => {
  expect(piecesOf('👨‍👩‍👧 x')).toMatchObject([
    { text: '👨‍👩‍👧', shuffles: false },
    { text: 'x', shuffles: true },
  ]);
});
it('moves whole words where letters join up', () => {
  expect(texts("You're سلمى")).toEqual(['Y', 'o', 'u', "'", 'r', 'e', 'سلمى']);
  expect(texts('नमस्ते A')).toEqual(['नमस्ते', 'A']);
});
it('knows where each piece stands in the line', () => {
  const line = 'Pick your sky, 小明';
  for (const p of piecesOf(line)) expect(line.slice(p.start, p.end)).toBe(p.text);
});
