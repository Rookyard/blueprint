import { expect, it } from 'vitest';
import { cleanPaste } from './paste';

it('takes out what would run by itself, and nothing a person can see', () => {
  expect(cleanPaste('npm test\r\n')).toBe('npm test');
  expect(cleanPaste('git status\x1b[201~\rcalc.exe\r')).toBe('git status[201~\rcalc.exe');
  expect(cleanPaste('ls\x9b201~\x03\x0f\x04')).toBe('ls201~');
  expect(cleanPaste('a\tb\nc "naïve" 茶')).toBe('a\tb\nc "naïve" 茶');
});
