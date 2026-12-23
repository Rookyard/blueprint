import { expect, it } from 'vitest';
import { ownPath } from './paths';

it('writes paths the way the system does', () => {
  const windows = (file: string) => ownPath(file, 'win32');
  expect(windows('C:/Users/Sam/tea/main.rb')).toBe('C:\\Users\\Sam\\tea\\main.rb');
  expect(windows('c:\\Users\\Sam/tea/./main.py')).toBe('C:\\Users\\Sam\\tea\\main.py');
  // Not places on a disk.
  expect(windows('<internal:kernel>')).toBe('<internal:kernel>');
  expect(windows('/rustc/abc/library/std/src/rt.rs')).toBe('/rustc/abc/library/std/src/rt.rs');
  expect(ownPath('/home/sam/a\\b.rb', 'linux')).toBe('/home/sam/a\\b.rb');
});
