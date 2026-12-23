// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import { canStart } from './editor';
import { expressionAt } from './editor/expression';
import { firstLineIn, joinWords, splitWords } from './where';
import { plainly, sayBreakpoint, withoutColors } from './words';

const span = (start: number, end: number) => ({
  range: { start: { line: start, column: 0 }, end: { line: end, column: 0 } },
  nameRange: { start: { line: start, column: 0 }, end: { line: start, column: 1 } },
});

test('a breakpoint on a function goes to the first line that does something', () => {
  expect(firstLineIn('function a(\n  b: string,\n): number {\n  // why\n\n  return 1;\n}', span(1, 7))).toBe(
    6,
  );
  expect(firstLineIn('def a(b):\n    """Says\n    more."""\n    return b', span(1, 4))).toBe(4);
  expect(firstLineIn('def a(b):\n    """Short."""\n    return b', span(1, 3))).toBe(3);
  expect(firstLineIn('const a = () => 1;', span(1, 1))).toBe(1);
  expect(firstLineIn('int a(int b)\n{\n  // why\n  return b;\n}', span(1, 5))).toBe(4);
  expect(firstLineIn('def total(teas)\n  # why\n  sum = 0\nend', span(1, 4))).toBe(3);
});
test('words to start with keep what is in quotes together, and Windows paths whole', () => {
  expect(splitWords('--port 3000 --name="Earl Grey" "C:\\My files\\a.csv" \'\'')).toEqual([
    '--port',
    '3000',
    '--name=Earl Grey',
    'C:\\My files\\a.csv',
    '',
  ]);
  const words = ['a', 'b c', 'say "hi" now'];
  expect(splitWords(joinWords(words))).toEqual(words);
});
test('pointing at a word looks up all of it that leads there, and never a call', () => {
  const line = '  const a = this.cart.items[0].name + go().b;';
  const at = (word: string) => expressionAt(line, line.indexOf(word) + 1)?.text;
  expect(at('name')).toBe('this.cart.items[0].name');
  expect(at('cart')).toBe('this.cart');
  expect(at('b;')).toBeUndefined();
  expect(expressionAt('  return tea->kind.name;', 20)?.text).toBe('tea->kind.name');
  expect(expressionAt('fn a() -> Tea {', 11)?.text).toBe('Tea');
  expect(expressionAt('    @name = name', 6)?.text).toBe('@name');
});
test('errors everybody meets are said in plain words, and others stay as they are', () => {
  expect(plainly("TypeError: Cannot read properties of undefined (reading 'name')")).toBe(
    'Something here is undefined, and the code asks it for name.',
  );
  expect(plainly("ValueError: invalid literal for int() with base 10: '3O'")).toContain("'3O'");
  expect(plainly('Error: The kettle is empty')).toBeNull();
});
test('breakpoints say what they do, and output loses its terminal colors', () => {
  expect(sayBreakpoint({ id: 'a', path: 'a.ts', line: 1, on: false, when: 'x > 2', after: 3 })).toBe(
    'off, when x > 2, from the 3rd time on',
  );
  expect(withoutColors('\u001b[32mready\u001b[0m in \u001b[1m2ms')).toBe('ready in 2ms');
});
test('files that only run inside a page are not offered to run by themselves', () => {
  expect(['tools/a.py', 'src/b.ts', 'cmd/c.go', 'src/App.test.tsx'].filter(canStart)).toHaveLength(4);
  expect(['src/main.rs', 'a.c', 'b.cpp', 'c.zig', 'd.rb', 'e.cs', 'f.swift'].filter(canStart)).toHaveLength(
    7,
  );
  expect(['src/App.tsx', 'src/a.d.ts', 'README.md', 'src/a.vue', 'tea.h'].filter(canStart)).toEqual([]);
});
