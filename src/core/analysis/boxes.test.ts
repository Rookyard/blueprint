import { describe, expect, it } from 'vitest';
import { parseSource, readOutline } from './typescript/outline';

const read = (text: string, path = 'a.tsx') => readOutline(path, parseSource(path, text)).symbols;
const boxes = (text: string, path?: string) => read(text, path).map((s) => `${s.kind} ${s.id.split('#')[1]}`);
const one = (text: string, name: string, path?: string) => {
  const found = read(text, path).find((s) => s.name === name);
  if (!found) throw new Error(`No ${name}`);
  return found;
};

describe('boxes in TypeScript and JavaScript', () => {
  it('knows functions, hooks, components, classes, types and values', () => {
    expect(
      boxes(`
        export function add() {}
        const useTea = () => 1;
        function Shelf() { return <ul />; }
        const Tin = ({ tea }: Props) => <li>{tea}</li>;
        class Cart {}
        interface Props { tea: string }
        type Id = string;
        enum Size { Small }
        const KEY = 'x', OTHER = 2;
      `),
    ).toEqual([
      'function add',
      'hook useTea',
      'component Shelf',
      'component Tin',
      'class Cart',
      'type Props',
      'type Id',
      'type Size',
      'value KEY',
      'value OTHER',
    ]);
  });
  it('names members and everything inside', () => {
    expect(
      boxes(`
        class Cart extends Base {
          static count = 0;
          items = [];
          constructor(private x: number) { super(); }
          get total() { return 1; }
          set total(v) {}
          add = (item) => { function check() {} };
          static make() {}
          #hidden() {}
          'odd name'() {}
          [Symbol.iterator]() {}
        }
        function outer() {
          const inner = () => { const deep = async () => {}; };
          function inner2() {}
          const notABox = 3;
        }
      `),
    ).toEqual([
      'class Cart',
      'method Cart.constructor',
      'method Cart.total',
      'method Cart.total~2',
      'method Cart.add',
      'function Cart.add.check',
      'method Cart.make',
      'method Cart.hidden',
      'method Cart.odd name',
      'method Cart.Symbol.iterator',
      'function outer',
      'function outer.inner',
      'function outer.inner.deep',
      'function outer.inner2',
    ]);
  });
  it('sees functions kept in objects', () => {
    expect(
      boxes(`
        export const api = {
          get() {},
          post: async (body) => {},
          nested: { deep: () => {} },
          limit: 3,
          shared,
        };
        export const useStore = create<State>()((set, get) => ({
          items: [],
          addItem: (item) => set({ items: [...get().items, item] }),
        }));
        function useTimer() {
          const helpers = { stop() {} };
          useEffect(() => { fetch('/x', { onError() {} }); });
          return { start: () => helpers.stop(), reset };
        }
      `),
    ).toEqual([
      'value api',
      'method api.get',
      'method api.post',
      'method api.nested.deep',
      'hook useStore',
      'method useStore.addItem',
      'hook useTimer',
      'method useTimer.helpers.stop',
      'method useTimer.start',
    ]);
  });
  it('gives a default export without a name the name of its file', () => {
    expect(one('export default function () {}', 'about', 'pages/about.tsx')).toMatchObject({
      id: 'pages/about.tsx#default',
      exported: true,
      nameRange: { start: { line: 1, column: 7 }, end: { line: 1, column: 14 } },
    });
    expect(one('export default () => <p />', 'shop', 'shop/index.tsx').kind).toBe('component');
    expect(boxes('export default class {\n go() {} }', 'x.ts')).toEqual([
      'class default',
      'method default.go',
    ]);
    expect(boxes('export default { data() {}, methods: { go() {} } }', 'x.js')).toEqual([
      'value default',
      'method default.data',
      'method default.methods.go',
    ]);
    expect(boxes('function a() {}\nexport default a;')).toEqual(['function a']);
  });
  it('sees through memo, forwardRef and other wrappers', () => {
    const text = `
      export const Row = React.memo(forwardRef<HTMLLIElement, RowProps>(function Row({ tea, ...rest }, ref) { return null; }));
      interface RowProps { tea: Tea; big?: boolean }
      const Page = memo(PageInner);
      const Lazy = lazy(() => import('./Page'));
      const save = debounce(async () => {}, 200);
      const Box = styled.div\`color: red\`;
    `;
    expect(boxes(text)).toEqual([
      'component Row',
      'type RowProps',
      'component Page',
      'component Lazy',
      'function save',
      'component Box',
    ]);
    expect(one(text, 'Row').params).toEqual([
      { name: 'tea', type: 'Tea', optional: false },
      { name: '...rest', type: undefined, optional: false },
    ]);
  });
  it('puts overloads together and numbers repeats', () => {
    const text = `
      /** Finds a tea. */
      export function find(id: string): Tea;
      export function find(id: number): Tea;
      export function find(id: any) { return id; }
      if (a) { function twice() {} } else { function twice() {} }
      class A { go(a: string): void; go(a: any) {} abstract stop(): void; }
    `;
    expect(boxes(text)).toEqual([
      'function find',
      'function twice',
      'function twice~2',
      'class A',
      'method A.go',
      'method A.stop',
    ]);
    expect(one(text, 'find')).toMatchObject({
      doc: 'Finds a tea.',
      range: { start: { line: 3 }, end: { line: 5 } },
    });
    expect(
      boxes(
        'declare function a(): void;\ndeclare function a(x: 1): void;\ndeclare const b: number;',
        'a.d.ts',
      ),
    ).toEqual(['function a', 'value b']);
  });
  it('reads older JavaScript', () => {
    expect(
      boxes(
        `
        function Tea(name) { this.name = name; this.pour = function () {}; }
        Tea.prototype.brew = function () {};
        Tea.make = () => new Tea();
        exports.steep = function () {};
        module.exports.limit = 3;
        exports.Tea = Tea;
        `,
        'tea.js',
      ),
    ).toEqual([
      'function Tea',
      'method Tea.pour',
      'method Tea.brew',
      'method Tea.make',
      'function steep',
      'value limit',
    ]);
    expect(one('function a() {}\nmodule.exports = { a };', 'a', 'a.js').exported).toBe(true);
    expect(boxes('module.exports = { get() {}, a };', 'lib/x.js')).toEqual([
      'value default',
      'method default.get',
    ]);
    expect(boxes('module.exports = function (x) {}', 'lib/x.js')).toEqual(['function default']);
  });
  it('writes signatures and comments for people', () => {
    const text = `
      /**
       * Adds an item. Returns the cart.
       * @param item what to add
       */
      export async function add<T>(item: T, count = 1, ...rest: string[]): Promise<Cart> {}
      // Keeps the last few brews
      // for the log.
      const KEEP = 20;
      // eslint-disable-next-line
      const other: Map<string, number> = new Map();
      class Shop extends Base implements Open {}
    `;
    expect(one(text, 'add')).toMatchObject({
      signature: 'add<T>(item: T, count = 1, ...rest: string[]): Promise<Cart>',
      doc: 'Adds an item.',
      async: true,
      exported: true,
      returns: 'Promise<Cart>',
      lines: 1,
      params: [
        { name: 'item', type: 'T', optional: false },
        { name: 'count', type: undefined, optional: true },
        { name: '...rest', type: 'string[]', optional: true },
      ],
    });
    expect(one(text, 'KEEP').doc).toBe('Keeps the last few brews for the log.');
    expect(one(text, 'other')).toMatchObject({ doc: undefined, signature: 'other: Map<string, number>' });
    expect(one(text, 'Shop').signature).toBe('class Shop extends Base implements Open');
  });
  it('reads anything without falling over', () => {
    for (const text of [
      '',
      '}}}',
      'class',
      'const = ;',
      'export default',
      '<div',
      'function (',
      '@',
      '\u0000',
      'import {',
    ]) {
      expect(() => read(text)).not.toThrow();
    }
  });
});

describe('bodyHash', () => {
  const hash = (text: string, name = 'pour') => one(text, name).bodyHash;
  const base = "function pour(cup) { const a = 'x y'; /* why */ return pour(cup, a, [1, 2]); }";
  it('stays the same through moves, renames, layout and comments', () => {
    const same = [
      `// up here\n\n${base}`,
      base.replaceAll('pour', 'fill'),
      `export ${base}`,
      base.replace("'x y'", '"x y"').replace('[1, 2]', '[\n1,\n2,\n]').replace('/* why */', '// because\n'),
      base.replaceAll('; ', '\n'),
    ];
    for (const text of same) expect(hash(text, text.includes('fill') ? 'fill' : 'pour')).toBe(hash(base));
  });
  it('changes with the code', () => {
    for (const text of [
      base.replace('x y', 'xy'),
      base.replace('1', '3'),
      base.replace('cup, a', 'a, cup'),
    ]) {
      expect(hash(text)).not.toBe(hash(base));
    }
    expect(hash('const pour = <p>Brew now</p>')).not.toBe(hash('const pour = <p>Brewnow</p>'));
    expect(hash("const pour = <p>Don't   go</p>")).toBe(hash("const pour = <p>\n  Don't go\n</p>"));
  });
});
