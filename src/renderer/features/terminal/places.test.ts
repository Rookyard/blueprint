import { describe, expect, it } from 'vitest';
import { placesIn } from './places';

const files = new Set(['src/cart.ts', 'src/App.tsx', 'tools/import_teas.py', 'src/[id].tsx']);
const find = (text: string, root = 'C:\\Users\\Sam\\Kettle') => placesIn(text, root, (p) => files.has(p));

describe('places in terminal output', () => {
  it('finds a file with a line and a column', () => {
    const text = 'src/cart.ts:12:5 - error TS2322';
    const [place] = find(text);
    expect(place).toEqual({ start: 0, end: 16, path: 'src/cart.ts', line: 12, column: 5 });
  });
  it.each([
    ['  at total (src/cart.ts:3:1)', 'src/cart.ts', 3],
    ['src\\App.tsx(7,14): error TS1005', 'src/App.tsx', 7],
    ['.\\src\\App.tsx', 'src/App.tsx', undefined],
    ['  File "C:\\Users\\Sam\\Kettle\\tools\\import_teas.py", line 9, in main', 'tools/import_teas.py', 9],
    ['c:/users/sam/kettle/src/cart.ts:2', 'src/cart.ts', 2],
    ['opened src/[id].tsx', 'src/[id].tsx', undefined],
  ])('reads %j', (text, path, line) => {
    expect(find(text)).toHaveLength(1);
    expect(find(text)[0]).toMatchObject({ path });
    expect(find(text)[0]?.line).toBe(line);
  });
  it("ignores files the project doesn't have, and plain words", () => {
    expect(find('node_modules/react/index.js:1:1 version 1.2.3 e.g. nothing.here')).toEqual([]);
  });
  it('stays quick on a very long line', () => {
    const before = performance.now();
    find('a/'.repeat(20_000));
    find('x.'.repeat(20_000));
    expect(performance.now() - before).toBeLessThan(500);
  });
});
