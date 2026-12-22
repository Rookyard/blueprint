import { describe, expect, it } from 'vitest';
import { matchSymbols } from './match';
import { parseSource, readOutline } from './typescript/outline';

const read = (files: Record<string, string>) =>
  Object.entries(files).flatMap(([path, text]) => readOutline(path, parseSource(path, text)).symbols);
const match = (before: Record<string, string>, after: Record<string, string>) =>
  matchSymbols(read(before), read(after)).map((m) => `${m.before} ${m.how} ${m.after}`);

const add = 'function add(a: number, b: number) {\n  const sum = a + b;\n  return sum;\n}';

describe('matchSymbols', () => {
  it('follows a new name and a new file', () => {
    expect(match({ 'a.ts': add }, { 'a.ts': add.replace('add', 'plus') })).toEqual([
      'a.ts#add renamed a.ts#plus',
    ]);
    expect(match({ 'a.ts': add }, { 'b.ts': `export ${add}` })).toEqual(['a.ts#add moved b.ts#add']);
    expect(match({ 'a.ts': add }, { 'a.ts': add.replace('a + b', 'a - b') })).toEqual([
      'a.ts#add changed a.ts#add',
    ]);
    expect(match({ 'a.ts': add }, { 'a.ts': 'const other = 1;' })).toEqual([]);
  });
  it('notices when a name now means something else', () => {
    const after = `${add.replace('add', 'plus')}\nfunction add() {\n  return null;\n}`;
    expect(match({ 'a.ts': add }, { 'a.ts': after })).toEqual(['a.ts#add renamed a.ts#plus']);
  });
  it('takes the members along with their class', () => {
    const cart = 'class Cart {\n  add(x) {\n    return x;\n  }\n  size() {\n    return 1;\n  }\n}';
    expect(match({ 'a.ts': cart }, { 'a.ts': cart.replace('Cart', 'Basket') })).toEqual([
      'a.ts#Cart renamed a.ts#Basket',
      'a.ts#Cart.add moved a.ts#Basket.add',
      'a.ts#Cart.size moved a.ts#Basket.size',
    ]);
  });
  it("doesn't guess", () => {
    const empty = 'const a = () => {};';
    expect(match({ 'a.ts': empty }, { 'b.ts': 'const z = () => {};' })).toEqual([]);
    expect(
      match({ 'a.ts': add }, { 'b.ts': add.replace('add', 'x'), 'c.ts': add.replace('add', 'y') }),
    ).toEqual([]);
  });
});
