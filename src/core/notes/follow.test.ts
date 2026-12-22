import { expect, test } from 'vitest';
import { codeOf, likeness, printOf, samePrint } from './follow';
import { readFunctions } from './testing';

const print = (text: string) => {
  const symbol = readFunctions('a.ts', text)[0];
  if (!symbol) throw new Error('no function in the test');
  return printOf(symbol, codeOf(text, symbol));
};
const total = `function total(items) {
  let sum = 0;
  for (const item of items) sum += item.price * item.count;
  return round(sum);
}`;

test('a new name, new spacing or an added export is still the same code', () => {
  expect(samePrint(print(total), print(total.replaceAll('total', 'sumUp')))).toBe(true);
  expect(samePrint(print(total), print(total.replace('  let', '\n\n      let')))).toBe(true);
  expect(samePrint(print(total), print(`export ${total}`))).toBe(true);
});
test('one different number is different code', () => {
  expect(samePrint(print(total), print(total.replace('sum = 0', 'sum = 1')))).toBe(false);
});
test('likeness is high for a small edit and low for other code', () => {
  const edited = print(total.replace('item.count', 'item.amount'));
  const other = print('function save(key) {\n  localStorage.setItem(key, JSON.stringify(state));\n}');
  expect(likeness(print(total).sample, edited.sample)).toBeGreaterThan(0.6);
  expect(likeness(print(total).sample, other.sample)).toBeLessThan(0.15);
  expect(likeness(undefined, other.sample)).toBeNull();
});
test('code is not read out of a text that the blueprint has not seen', () => {
  const symbol = readFunctions('a.ts', total)[0];
  if (!symbol) throw new Error('no function in the test');
  expect(codeOf(`// a new first line\n${total}`, symbol)).toBeNull();
  expect(codeOf('', symbol)).toBeNull();
});
