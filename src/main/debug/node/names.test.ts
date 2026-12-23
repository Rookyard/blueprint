import { expect, it } from 'vitest';
import { scriptOf } from './index';

it('knows the script a running program was started with, on every system', () => {
  expect(scriptOf('file:///home/sam/tick.js')).toBe('/home/sam/tick.js');
  expect(scriptOf('file:///C:/Users/s%C3%A1m/tick.js')).toBe('C:/Users/sám/tick.js');
  expect(scriptOf('file://C:\\Users\\sam\\tick.js')).toBe('C:\\Users\\sam\\tick.js');
  expect(scriptOf('file:///tmp/100%.js')).toBe('/tmp/100%.js');
  expect(scriptOf('')).toBe('');
});
