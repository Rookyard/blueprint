import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { applyReplacement, changedLines, insideProject, trimOutput } from './conversation';

describe('paths programs send', () => {
  const windows = 'C:\\Users\\Sam\\my project';
  test.each([
    ['C:\\Users\\Sam\\my project\\src\\a.ts', 'src/a.ts'],
    ['c:/users/sam/MY PROJECT/src/a.ts', 'src/a.ts'],
    ['/c/Users/Sam/my project/src/a.ts', 'src/a.ts'],
    ['\\\\?\\C:\\Users\\Sam\\my project\\a.ts', 'a.ts'],
    ['src\\a.ts', 'src/a.ts'],
    ['.\\src\\..\\b.ts', 'b.ts'],
    ['C:\\Users\\Sam\\my project', ''],
    ['C:\\Users\\Sam\\my project-secret\\a.ts', null],
    ['C:\\Users\\Sam\\my project\\..\\other\\a.ts', null],
    ['..\\other\\a.ts', null],
    ['D:\\a.ts', null],
    ['\\\\server\\share\\a.ts', null],
  ])('%s', (given, wanted) => {
    expect(insideProject(windows, given)).toBe(wanted);
  });
  test('on other systems, where case matters', () => {
    expect(insideProject('/home/sam/p', '/home/sam/p/a.ts')).toBe('a.ts');
    expect(insideProject('/home/sam/p', 'file:///home/sam/p/a%20b.ts')).toBe('a b.ts');
    expect(insideProject('/home/sam/p', '/home/sam/P/a.ts')).toBeNull();
    expect(insideProject('/home/sam/p', '/etc/passwd')).toBeNull();
  });
  test.skipIf(process.platform === 'win32')('a folder that was opened through a link', async () => {
    const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'linked-')));
    await mkdir(path.join(home, 'real/src'), { recursive: true });
    await symlink(path.join(home, 'real'), path.join(home, 'link'));
    const root = path.join(home, 'link');
    expect(insideProject(root, `${home}/link/src/a.ts`)).toBe('src/a.ts');
    expect(insideProject(root, `${home}/real/src/a.ts`)).toBe('src/a.ts');
    expect(insideProject(root, `${home}/real`)).toBe('');
    expect(insideProject(root, `${home}/real/../secret.txt`)).toBeNull();
    expect(insideProject(root, `${home}/secret.txt`)).toBeNull();
    await rm(home, { recursive: true });
  });
});

describe('replacing text', () => {
  test('keeps Windows line breaks when the agent sent plain ones', () => {
    expect(applyReplacement('a\r\nb\r\nc\r\n', 'a\nb', 'x\ny\nz')).toBe('x\r\ny\r\nz\r\nc\r\n');
  });
  test('takes the new text as it is, dollar signs included', () => {
    expect(applyReplacement('price = 1', '1', "$& $1 $'")).toBe("price = $& $1 $'");
    expect(applyReplacement('a a', 'a', 'b', true)).toBe('b b');
  });
  test('says so when the old text is missing', () => {
    expect(applyReplacement('abc', 'x', 'y')).toBeNull();
    expect(applyReplacement('abc', '', 'y')).toBeNull();
    expect(applyReplacement('', '', 'y')).toBe('y');
  });
});

test('finds the lines that changed', () => {
  expect(changedLines('a\nb\nc', 'a\nx\ny\nc')).toEqual({ line: 2, lines: 2 });
  expect(changedLines('', 'a\nb')).toEqual({ line: 1, lines: 2 });
  expect(changedLines('a\nb\nc', 'a\nc')).toEqual({ line: 2, lines: 1 });
  expect(changedLines('same', 'same')).toEqual({ line: 1, lines: 1 });
});
test('very long output keeps its start and end', () => {
  const text = trimOutput(`first${'x'.repeat(300_000)}last`);
  expect(text.length).toBeLessThan(201_000);
  expect(text.startsWith('first') && text.endsWith('last')).toBe(true);
});
