import { expect, test } from 'vitest';
import type { SymbolNode, Wire } from '../../../shared';
import { type Code, pickExample, sayTies } from './examples';

const at = { line: 1, column: 0 };
const range = { start: at, end: at };
type Given = Partial<SymbolNode> & { id: string };
/** `a > b`: a uses b. */
function codeOf(given: Given[], ties: string[] = []): Code {
  const code = { symbols: {}, files: {}, into: new Map(), out: new Map() } as unknown as {
    symbols: Record<string, SymbolNode>;
    files: Record<string, { symbols: string[] }>;
    into: Map<string, Wire[]>;
    out: Map<string, Wire[]>;
  };
  for (const one of given) {
    const [path = '', name = ''] = one.id.split('#');
    code.symbols[one.id] = {
      name,
      path,
      kind: 'function',
      range,
      nameRange: range,
      params: [],
      signature: '',
      exported: false,
      async: false,
      lines: 12,
      bodyHash: '',
      ...one,
    };
    code.files[path] = { symbols: [...(code.files[path]?.symbols ?? []), one.id] };
  }
  for (const tie of ties) {
    const [from = '', to = ''] = tie.split(' > ');
    const wire: Wire = { id: tie, from, to, kind: 'calls', sites: [], certainty: 'sure' };
    code.out.set(from, [...(code.out.get(from) ?? []), wire]);
    code.into.set(to, [...(code.into.get(to) ?? []), wire]);
  }
  return code;
}

test('picks a function that a few others use, not the biggest or the first', () => {
  const code = codeOf(
    [
      { id: 'src/main.ts#main', lines: 300 },
      { id: 'src/cart.ts#total', doc: 'Adds it all up.' },
      { id: 'src/cart.ts#tax' },
      { id: 'src/shop.ts#Shop' },
      { id: 'src/log.ts#log', lines: 2 },
    ],
    [
      'src/shop.ts#Shop > src/cart.ts#total',
      'src/main.ts#main > src/cart.ts#total',
      'src/cart.ts#total > src/cart.ts#tax',
      ...['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map((x) => `src/${x}.ts#${x} > src/log.ts#log`),
    ],
  );
  expect(pickExample(code)).toBe('src/cart.ts#total');
});
test('leaves tests, settings and generated code alone while there is anything else', () => {
  const aside = [
    'vite.config.ts#plugins',
    'tests/cart.ts#makeCart',
    'src/cart.test.ts#fill',
    'scripts/release.ts#publish',
    'src/generated/api.ts#fetchAll',
    'app/test_cart.py#fill',
  ];
  const ties = aside.flatMap((id) => [`x.ts#x > ${id}`, `y.ts#y > ${id}`, `${id} > z.ts#z`]);
  const code = codeOf([...aside.map((id) => ({ id })), { id: 'src/cart.ts#total' }], ties);
  expect(pickExample(code)).toBe('src/cart.ts#total');
  // With nothing else, one of those is better than nothing.
  expect(pickExample(codeOf([{ id: 'scripts/release.ts#publish' }]))).toBe('scripts/release.ts#publish');
});
test('there may be nothing to pick', () => {
  expect(pickExample(codeOf([]))).toBeNull();
  expect(pickExample(codeOf([{ id: 'a.ts#Tea', kind: 'type' }]))).toBeNull();
  expect(pickExample(codeOf([{ id: 'a.ts#(callback)', name: '(callback)' }]))).toBeNull();
  expect(pickExample(codeOf([{ id: 'src/a.ts#work' }]), (path) => path === 'src/b.ts')).toBeNull();
});
test('picks the same one every time, whatever order the files were read in', () => {
  const given = ['src/c.ts#three', 'src/a.ts#one', 'src/b.ts#two'].map((id) => ({ id }));
  expect(pickExample(codeOf(given))).toBe(pickExample(codeOf([...given].reverse())));
});
test('a very big project takes no noticeable time', () => {
  const given = Array.from({ length: 150_000 }, (_, i) => ({ id: `src/p${i >> 3}/file.ts#work${i}` }));
  const code = codeOf(given.slice(0, 1));
  const [first] = Object.values(code.symbols);
  for (const { id } of given) {
    const [path = '', name = ''] = id.split('#');
    code.symbols[id] = { ...(first as SymbolNode), id, path, name };
  }
  const since = performance.now();
  expect(pickExample(code)).not.toBeNull();
  expect(performance.now() - since).toBeLessThan(3000);
});

test('says who is around a function, and only what is true', () => {
  const say = (ties: string[]) => sayTies('a.ts#pour', codeOf([{ id: 'a.ts#pour' }], ties));
  expect(say([])).toBe('Nothing else uses it yet.');
  expect(say(['b.ts#App > a.ts#pour'])).toBe('App uses it.');
  expect(say(['b.ts#App > a.ts#pour', 'c.ts#Dial > a.ts#pour'])).toBe('App and Dial use it.');
  const four = ['App', 'Dial', 'Shelf', 'Log'].map((name) => `b.ts#${name} > a.ts#pour`);
  expect(say(four)).toBe('App, Dial and 2 more use it.');
  expect(say(['a.ts#pour > b.ts#heat'])).toBe('It uses heat.');
  // Calling itself, or being called from inside itself, is no tie to anything else.
  expect(say(['a.ts#pour > a.ts#pour', 'a.ts#pour.again > a.ts#pour'])).toBe('Nothing else uses it yet.');
});
