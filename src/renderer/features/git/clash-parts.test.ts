import { expect, test } from 'vitest';
import { clashesIn, clashParts, putTogether } from './clash-parts';

const file = (eol = '\n') =>
  ['a', '<<<<<<< HEAD', 'mine', '=======', 'theirs 1', 'theirs 2', '>>>>>>> bigger-dial', 'b', ''].join(eol);

test('finds both sides, and who they are', () => {
  const parts = clashParts(file())!;
  expect(clashesIn(parts)).toEqual([
    {
      kind: 'clash',
      index: 0,
      ours: ['mine'],
      theirs: ['theirs 1', 'theirs 2'],
      here: 'HEAD',
      there: 'bigger-dial',
    },
  ]);
});

test('each choice gives a whole file', () => {
  const parts = clashParts(file())!;
  expect(putTogether(parts, {})).toBeNull();
  expect(putTogether(parts, { 0: 'ours' })).toBe('a\nmine\nb\n');
  expect(putTogether(parts, { 0: 'theirs' })).toBe('a\ntheirs 1\ntheirs 2\nb\n');
  expect(putTogether(parts, { 0: 'both' })).toBe('a\nmine\ntheirs 1\ntheirs 2\nb\n');
  expect(putTogether(parts, { 0: { text: 'new' } })).toBe('a\nnew\nb\n');
  expect(putTogether(parts, { 0: { text: '' } })).toBe('a\nb\n');
});

test('keeps the line endings of Windows, also for lines written here', () => {
  const parts = clashParts(file('\r\n'))!;
  expect(putTogether(parts, { 0: 'theirs' })).toBe('a\r\ntheirs 1\r\ntheirs 2\r\nb\r\n');
  expect(putTogether(parts, { 0: { text: 'x\ny' } })).toBe('a\r\nx\r\ny\r\nb\r\n');
});

test('leaves out what was there before, when git writes that too', () => {
  const text = '<<<<<<< HEAD\nmine\n||||||| 1234\nold\n=======\ntheirs\n>>>>>>> x';
  expect(putTogether(clashParts(text)!, { 0: 'both' })).toBe('mine\ntheirs');
});

test('one side can be empty', () => {
  const text = '<<<<<<< HEAD\n=======\ntheirs\n>>>>>>> x\nrest';
  expect(putTogether(clashParts(text)!, { 0: 'ours' })).toBe('rest');
});

test('while commits are being moved, the lines git writes last are the ones of the person', () => {
  const parts = clashParts(file(), true)!;
  expect(clashesIn(parts)[0]).toMatchObject({
    ours: ['theirs 1', 'theirs 2'],
    theirs: ['mine'],
    here: 'bigger-dial',
  });
  expect(putTogether(parts, { 0: 'both' })).toBe('a\ntheirs 1\ntheirs 2\nmine\nb\n');
});

test('half a mark is nothing to choose from', () => {
  expect(clashParts('<<<<<<< HEAD\nmine\n=======\ntheirs')).toBeNull();
  expect(clashParts('mine\n>>>>>>> x')).toBeNull();
  expect(clashParts('<<<<<<< HEAD\nmine\n>>>>>>> x')).toBeNull();
});

test('a line of equal signs in ordinary text is not a mark', () => {
  const text = 'Title\n=======\ntext';
  expect(clashParts(text)).toEqual([{ kind: 'same', lines: text.split('\n') }]);
});
