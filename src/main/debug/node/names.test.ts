import { expect, it } from 'vitest';
import { realPlace, scriptOf } from './index';

it('knows the script a running program was started with, on every system', () => {
  expect(scriptOf('file:///home/sam/tick.js')).toBe('/home/sam/tick.js');
  expect(scriptOf('file:///C:/Users/s%C3%A1m/tick.js')).toBe('C:/Users/sám/tick.js');
  expect(scriptOf('file://C:\\Users\\sam\\tick.js')).toBe('C:\\Users\\sam\\tick.js');
  expect(scriptOf('file:///tmp/100%.js')).toBe('/tmp/100%.js');
  expect(scriptOf('')).toBe('');
});
it('puts right what Node writes for a place on Windows', () => {
  const root = 'C:\\Users\\sam\\my_shop';
  expect(realPlace('C:_Users_sam_my_shop_tick.js', root)).toBe('C:\\Users\\sam\\my_shop/tick.js');
  expect(realPlace('C:_Users_sam_other_tick.js', root)).toBe('C:_Users_sam_other_tick.js');
  expect(realPlace('/home/sam/a_b.js', '/home/sam')).toBe('/home/sam/a_b.js');
});
