import { describe, expect, it } from 'vitest';
import { finishBlock, readFence, splitBlocks } from './blocks';
import { colorCode } from './highlight';

describe('cutting a message into pieces', () => {
  it('cuts at empty lines, but not inside code or lists', () => {
    const text = 'One\n\n```ts\na\n\nb\n```\nTwo\n\n1. x\n\n   more\n\n2. y\n\nEnd';
    expect(splitBlocks(text)).toEqual(['One', '```ts\na\n\nb\n```', 'Two', '1. x\n\n   more\n\n2. y', 'End']);
  });
  it('gives the same first pieces however far the text has come', () => {
    const text = 'Hello there\n\n- a\n- b\n\n```js\nconst x = 1;\n\nlet y;\n```\n\nDone **now**.\n\nBye';
    const whole = splitBlocks(text);
    for (let i = 1; i <= text.length; i++) {
      const part = splitBlocks(text.slice(0, i));
      expect(part.slice(0, -2)).toEqual(whole.slice(0, Math.max(0, part.length - 2)));
    }
  });
});

it('finishes what is half written, and leaves finished text alone', () => {
  const cases: Array<[string, string]> = [
    ['this is **bo', 'this is **bo**'],
    ['this is **', 'this is '],
    ['this is **bold*', 'this is **bold**'],
    ['call `steep', 'call `steep`'],
    ['call `', 'call '],
    ['see [the docs](https://exa', 'see the docs'],
    ['see [the do', 'see the do'],
    ['a **b** and `**`', 'a **b** and `**`'],
    ['```ts\nconst a = `x', '```ts\nconst a = `x'],
    ['2 * 3 = 6', '2 * 3 = 6'],
  ];
  for (const [half, whole] of cases) expect(finishBlock(half)).toBe(whole);
});

it('reads where a code block comes from', () => {
  expect(readFence('ts')).toEqual({ language: 'ts' });
  expect(readFence('ts src/a.ts')).toMatchObject({ language: 'ts', path: 'src/a.ts' });
  expect(readFence('12:20:src/a.tsx')).toEqual({ language: 'tsx', path: 'src/a.tsx', line: 12 });
  expect(readFence('')).toMatchObject({ language: '' });
});

it('colors code and never changes it', () => {
  const code = 'export const a = (b: string) => `x` + b; // hi\n\nclass C {}';
  const pieces = colorCode(code, 'ts');
  expect(pieces.map((p) => p.text).join('')).toBe(code);
  expect(pieces.find((p) => p.text === 'export')?.kind).toBe('keyword');
  const diff = colorCode('--- a.ts\n- old\n+ new\n same', 'diff');
  expect(diff.map((p) => p.kind)).toEqual(['', 'removed', 'added', '']);
  expect(diff.map((p) => p.text).join('')).toBe('--- a.ts\n- old\n+ new\n same');
  expect(colorCode('anything', 'nope')).toEqual([{ text: 'anything', kind: '' }]);
});
