import { expect, it } from 'vitest';
import { realPlace } from './links';

it('says where a link really goes when its words name another place', () => {
  expect(realPlace('https://evil.example/login', 'https://github.com/login')).toBe('evil.example');
  expect(realPlace('https://github.com.evil.example', 'github.com')).toBe('github.com.evil.example');
  expect(realPlace('https://github.com@evil.example', 'github.com')).toBe('evil.example');
  expect(realPlace('https://www.github.com/a', 'github.com/a')).toBeNull();
  expect(realPlace('https://github.com/a', 'the pull request')).toBeNull();
  expect(realPlace('https://nodejs.org/api', 'Node.js docs')).toBeNull();
  expect(realPlace('https://nodejs.org/api', 'fs.readFile')).toBeNull();
});
