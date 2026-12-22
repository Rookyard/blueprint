import { describe, expect, it } from 'vitest';
import { boxesOf, wiresOf } from './testing';

describe('wires in TypeScript and JavaScript', () => {
  it('follows imports of every kind', async () => {
    expect(
      await wiresOf({
        'lib/a.ts': 'export function a() {}\nexport default function main() {}\nexport const b = () => 1;',
        'lib/anon.ts': 'export default () => 2;',
        'lib/index.ts':
          "export * from './a';\nexport { a as renamed, default as Main } from './a';\nexport * as all from './a';",
        'one.ts': "import { a } from './lib/a';\nexport function one() { a(); }",
        'two.ts': "import main, { b as bee } from './lib/a.js';\nexport function two() { main(); bee(); }",
        'three.ts': "import * as lib from './lib/a';\nexport function three() { lib.a(); lib.default(); }",
        'four.ts':
          "import { a, renamed, Main, all } from './lib';\nexport function four() { renamed(); Main(); all.b(); }",
        'five.ts': "import thing from './lib/anon';\nexport const five = () => thing();",
        'six.ts': "export async function six() { const { b } = await import('./lib/a'); b(); }",
      }),
    ).toEqual([
      'five.ts#five calls lib/anon.ts#default',
      'four.ts#four calls lib/a.ts#a',
      'four.ts#four calls lib/a.ts#b',
      'four.ts#four calls lib/a.ts#main',
      'one.ts#one calls lib/a.ts#a',
      'six.ts#six calls lib/a.ts#b',
      'six.ts#six uses lib/a.ts#main',
      'three.ts#three calls lib/a.ts#a',
      'three.ts#three calls lib/a.ts#main',
      'two.ts#two calls lib/a.ts#b',
      'two.ts#two calls lib/a.ts#main',
    ]);
  });
  it('follows path aliases from several configs, and @/ without one', async () => {
    const wires = await wiresOf({
      'package.json': '{ "name": "shop", "imports": { "#db/*": "./src/db/*.ts" } }',
      'tsconfig.json':
        '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }] }',
      'tsconfig.base.json':
        '{ "compilerOptions": { "baseUrl": ".", "paths": { "~lib/*": ["src/lib/*"], "cart": ["src/cart/index.ts"] } } }',
      'tsconfig.app.json': '// comments are fine\n{ "extends": "./tsconfig.base", "include": ["src"], }',
      'tsconfig.node.json':
        '{ "include": ["build.ts"], "compilerOptions": { "paths": { "~lib/*": ["./tools/*"] } } }',
      'src/lib/money.ts': 'export function format() {}',
      'tools/money.ts': 'export function format() {}',
      'src/cart/index.ts': 'export function add() {}',
      'src/db/read.ts': 'export function read() {}',
      'src/app.ts':
        "import { format } from '~lib/money';\nimport { add } from 'cart';\nimport { read } from '#db/read';\nimport { read as r2 } from '@/db/read';\nexport function app() { format(); add(); read(); }\nexport const again = () => r2();",
      'build.ts': "import { format } from '~lib/money';\nexport function build() { format(); }",
    });
    expect(wires).toEqual([
      'build.ts#build calls tools/money.ts#format',
      'src/app.ts#again calls src/db/read.ts#read',
      'src/app.ts#app calls src/cart/index.ts#add',
      'src/app.ts#app calls src/db/read.ts#read',
      'src/app.ts#app calls src/lib/money.ts#format',
    ]);
  });
  it('crosses packages in a monorepo without anything installed or built', async () => {
    expect(
      await wiresOf({
        'package.json': '{ "workspaces": ["packages/*"] }',
        'packages/ui/package.json':
          '{ "name": "@shop/ui", "exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" }, "./button": "./dist/button.js", "./icons/*": "./dist/icons/*.js" } }',
        'packages/ui/src/index.ts': "export { Button } from './button';",
        'packages/ui/src/button.tsx': 'export function Button() { return <b />; }',
        'packages/ui/src/icons/cup.tsx': 'export const Cup = () => <i />;',
        'packages/money/package.json': '{ "name": "money", "main": "lib/main.js" }',
        'packages/money/lib/main.js': 'exports.cents = function (n) { return n; };',
        'packages/web/package.json': '{ "name": "web" }',
        'packages/web/app.tsx':
          "import { Button } from '@shop/ui';\nimport { Button as B2 } from '@shop/ui/button';\nimport { Cup } from '@shop/ui/icons/cup';\nimport { cents } from 'money';\nexport function App() { cents(1); return <><Button /><B2 /><Cup /></>; }",
      }),
    ).toEqual([
      'packages/web/app.tsx#App calls packages/money/lib/main.js#cents',
      'packages/web/app.tsx#App renders packages/ui/src/button.tsx#Button',
      'packages/web/app.tsx#App renders packages/ui/src/icons/cup.tsx#Cup',
    ]);
  });
  it('follows methods, this, super, new and extends', async () => {
    expect(
      await wiresOf({
        'base.ts': 'export class Base { constructor() {} log() {} static make() { return new Base(); } }',
        'cart.ts': `
          import { Base } from './base';
          export class Cart extends Base {
            constructor() { super(); this.add('a'); }
            add(item: string) { this.log(); super.log(); this.#count(); }
            #count() {}
            handler = () => { this.add('b'); };
            get total() { return 1; }
          }
          export function makeCart(): Cart { return new Cart(); }
        `,
        'use.ts': `
          import { makeCart, Cart } from './cart';
          import { Base } from './base';
          export function use(carts: Cart[], maybe?: Cart) {
            makeCart().add('x');
            carts.forEach((cart) => cart.log());
            maybe?.handler();
            return carts[0].total;
          }
          export const direct = () => Base.make().log();
        `,
      }),
    ).toEqual([
      'base.ts#Base.make creates base.ts#Base',
      'cart.ts#Cart extends base.ts#Base',
      'cart.ts#Cart.add calls base.ts#Base.log',
      'cart.ts#Cart.add calls cart.ts#Cart.count',
      'cart.ts#Cart.constructor calls base.ts#Base.constructor',
      'cart.ts#Cart.constructor calls cart.ts#Cart.add',
      'cart.ts#Cart.handler calls cart.ts#Cart.add',
      'cart.ts#makeCart creates cart.ts#Cart',
      'use.ts#direct calls base.ts#Base.log',
      'use.ts#direct calls base.ts#Base.make',
      'use.ts#use calls base.ts#Base.log',
      'use.ts#use calls cart.ts#Cart.add',
      'use.ts#use calls cart.ts#Cart.handler',
      'use.ts#use calls cart.ts#makeCart',
      'use.ts#use uses cart.ts#Cart.total',
    ]);
  });
  it('follows components, hooks, callbacks and wrappers', async () => {
    expect(
      await wiresOf({
        'ui.tsx': `
          import { memo, forwardRef, lazy, useCallback } from 'react';
          function RowInner() { return <li />; }
          export const Row = memo(RowInner);
          export const Input = forwardRef((props, ref) => <input ref={ref} onChange={() => track()} />);
          export const Page = lazy(() => import('./page'));
          export const Menu = { Item: () => <i />, };
          export function track() {}
        `,
        'page.tsx': 'export default function Page() { return <main />; }',
        'useCart.ts': `
          export function useCart() {
            const add = (x: string) => {};
            function clear() {}
            return { add, clear, count: 1, wipe: clear };
          }
        `,
        'app.tsx': `
          import { Row, Input, Page, Menu, track } from './ui';
          import { useCart } from './useCart';
          export function App({ onSave }) {
            const { add, wipe } = useCart();
            const cart = useCart();
            const save = useCallback(() => { add('x'); onSave(); }, []);
            setTimeout(track, 10);
            [1].map(track);
            return <><Row /><Input onInput={save} onBlur={cart.clear} onClick={wipe} /><Page /><Menu.Item /></>;
          }
        `,
      }),
    ).toEqual([
      'app.tsx#App calls useCart.ts#useCart',
      'app.tsx#App renders ui.tsx#Input',
      'app.tsx#App renders ui.tsx#Menu.Item',
      'app.tsx#App renders ui.tsx#Page',
      'app.tsx#App renders ui.tsx#Row',
      'app.tsx#App uses app.tsx#App.save',
      'app.tsx#App uses ui.tsx#track',
      'app.tsx#App uses useCart.ts#useCart.clear',
      'app.tsx#App.save calls useCart.ts#useCart.add',
      'ui.tsx#Input calls ui.tsx#track',
      'ui.tsx#Page uses page.tsx#Page',
      'ui.tsx#Row uses ui.tsx#RowInner',
      'useCart.ts#useCart uses useCart.ts#useCart.add',
      'useCart.ts#useCart uses useCart.ts#useCart.clear',
    ]);
  });
  it('finds who really does what an interface only describes', async () => {
    const files = {
      'timer.ts': `
        export interface Timer { start(): void; stop: () => void }
        export class Kettle implements Timer { start() {} stop = () => {}; }
      `,
      'use.ts':
        "import type { Timer } from './timer';\nexport function go(t: Timer) { t.start(); const { stop } = t; stop(); }",
    };
    expect(await wiresOf(files)).toEqual([
      'timer.ts#Kettle extends timer.ts#Timer',
      'use.ts#go calls timer.ts#Kettle.start ?',
      'use.ts#go calls timer.ts#Kettle.stop ?',
    ]);
  });
  it('reads plain JavaScript with require and no config at all', async () => {
    expect(
      await wiresOf({
        'lib/math.js':
          'function add(a, b) { return a + b; }\nfunction twice(a) { return add(a, a); }\nmodule.exports = { add, twice };',
        'lib/tea.js':
          'function Tea() {}\nTea.prototype.brew = function () { this.pour(); };\nTea.prototype.pour = function () {};\nmodule.exports = Tea;',
        'index.js':
          "const math = require('./lib/math');\nconst { twice } = require('./lib/math');\nconst Tea = require('./lib/tea');\nfunction run() { math.add(1, 2); twice(3); const t = new Tea(); t.brew(); }\nrun();",
      }),
    ).toEqual(
      [
        'index.js calls index.js#run',
        'index.js#run calls lib/math.js#add',
        'index.js#run calls lib/math.js#twice',
        'index.js#run calls lib/tea.js#Tea.brew',
        'index.js#run creates lib/tea.js#Tea',
        'lib/math.js#twice calls lib/math.js#add',
        'lib/tea.js#Tea.brew calls lib/tea.js#Tea.pour',
      ].sort(),
    );
  });
  it('is not fooled by names', async () => {
    expect(
      await wiresOf({
        'a.ts': 'export function map() {}\nexport function log() {}\nexport const name = 1;',
        'b.ts': `
          import { map as other } from './a';
          function map() {}
          export function go(log: () => void) {
            [1].map((x) => x);
            log();
            console.log(name);
            const o = { name: 2, map: 1 };
            label: for (;;) break label;
            map();
            return o.name;
          }
          export type T = typeof other;
        `,
        'c.ts':
          'export class A { map() { return new Map().get(1); } }\nexport const x = (a: any) => a.map();',
      }),
    ).toEqual(['b.ts#go calls b.ts#map']);
  });
  it('follows a call that can mean several functions to all of them', async () => {
    expect(
      await wiresOf({
        'a.ts': `
          export function py(text: string) { return text; }
          export function go(text: string) { return text; }
          export const readers = { py, go };
        `,
        'b.ts': `
          import { go, py, readers } from './a';
          export function one(kind: 'py' | 'go') { const read = { py, go }[kind]; read(''); }
          export function two(kind: 'py' | 'go') { readers[kind](''); }
          export function three(isOld: boolean) { const read = isOld ? py : go; return read(''); }
          export function four(isOld: boolean) { return (isOld ? py : go)(''); }
        `,
      }),
    ).toEqual([
      'a.ts#readers uses a.ts#go',
      'a.ts#readers uses a.ts#py',
      'b.ts#four calls a.ts#go',
      'b.ts#four calls a.ts#py',
      'b.ts#four uses a.ts#go',
      'b.ts#four uses a.ts#py',
      'b.ts#one calls a.ts#go',
      'b.ts#one calls a.ts#py',
      'b.ts#one uses a.ts#go',
      'b.ts#one uses a.ts#py',
      'b.ts#three calls a.ts#go',
      'b.ts#three calls a.ts#py',
      'b.ts#three uses a.ts#go',
      'b.ts#three uses a.ts#py',
      'b.ts#two calls a.ts#go',
      'b.ts#two calls a.ts#py',
    ]);
  });
  it('gives overloads, enums, namespaces and tagged templates their wires', async () => {
    expect(
      await wiresOf({
        'a.ts': `
          export function find(id: string): number;
          export function find(id: number): number;
          export function find(id: any) { return 1; }
          export enum Size { Small }
          export namespace Tools { export function fix() {} }
          export const html = (s: TemplateStringsArray) => '';
          export const { left, right } = find('x') as any;
          export const table = { a: find, b() {} };
        `,
        'b.ts':
          // biome-ignore lint/suspicious/noTemplateCurlyInString: this is code to read
          "import { find, Size, Tools, html, right, table } from './a';\nexport function b() { find(1); Tools.fix(); right(); table.b(); table['b'](); return html`x${Size.Small}`; }",
      }),
    ).toEqual([
      'a.ts#left calls a.ts#find',
      'a.ts#right calls a.ts#find',
      'a.ts#table uses a.ts#find',
      'b.ts#b calls a.ts#Tools.fix',
      'b.ts#b calls a.ts#find',
      'b.ts#b calls a.ts#html',
      'b.ts#b calls a.ts#right',
      'b.ts#b calls a.ts#table.b',
      'b.ts#b uses a.ts#Size',
    ]);
  });
  it('says exactly where', async () => {
    const { readProject } = await import('./testing');
    const { service } = readProject({ 'a.ts': 'function a() {}\nfunction b() {\n  a();\n  x.y(a());\n}' });
    expect((await service.get()).wires['a.ts#b>a.ts#a>calls']?.sites).toEqual([
      { start: { line: 3, column: 2 }, end: { line: 3, column: 3 } },
      { start: { line: 4, column: 6 }, end: { line: 4, column: 7 } },
    ]);
  });

  it('goes through files that only pass on what they require', async () => {
    const files = {
      'index.js': `module.exports = require('./lib/shop');`,
      'lib/shop.js': `const mix = require('./mix'); const path = require('path');
exports = module.exports = createShop;
function createShop() { return mix(path.sep); }
exports.Shelf = require('./shelf').Shelf;`,
      'lib/mix.js': `module.exports = function mix() {};`,
      'lib/shelf.js': `class Shelf { put() {} }\nmodule.exports = { Shelf };`,
      'app.js': `const shop = require('./');\nfunction open() { return new shop.Shelf(shop()); }`,
    };
    expect(await wiresOf(files)).toEqual([
      'app.js#open calls lib/shop.js#createShop',
      'app.js#open creates lib/shelf.js#Shelf',
      'lib/shop.js uses lib/shelf.js#Shelf',
      'lib/shop.js#createShop calls lib/mix.js#default',
    ]);
    // `const path = require('path')` is an import, not one of the project's own things.
    expect(await boxesOf(files)).toEqual([
      'function app.js#open',
      'function lib/mix.js#default',
      'class lib/shelf.js#Shelf',
      'method lib/shelf.js#Shelf.put',
      'function lib/shop.js#createShop',
    ]);
  });
  it('knows that a server uses the routes it requires on the spot', async () => {
    const wires = await wiresOf({
      'app.js': `const app = make();\nfunction make() { return {}; }
app.use('/cart', require('./cart'));\napp.use('/user', require('./user'));\napp.use(require('./log'));`,
      'cart.js': `const router = {};\nmodule.exports = router;`,
      'user.js': `module.exports = class User {};`,
      'log.js': `module.exports = { write() {} };`,
    });
    expect(wires).toEqual(
      expect.arrayContaining([
        'app.js uses cart.js#router',
        'app.js uses user.js#default',
        'app.js uses log.js#default',
      ]),
    );
  });
});
