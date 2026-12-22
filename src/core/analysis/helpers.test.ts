import { describe, expect, it } from 'vitest';
import { readProject } from './testing';

const files = {
  'tsconfig.json': '{ "compilerOptions": { "strict": true, "jsx": "react-jsx", "lib": ["ES2023", "DOM"] } }',
  'src/cart.ts': `/** Things to buy. */
export class Cart {
  items: string[] = [];
  /** Puts one in. */
  add(item: string): number {
    return this.items.push(item);
  }
}
export const cart = new Cart();
`,
  'src/use.ts': `import { cart } from './cart';
export function use() {
  cart.add('tea');
  return cart.items.length;
}
`,
};

describe('language help', () => {
  it('says what something is, with its box', async () => {
    const { service } = readProject(files);
    expect(await service.hover('src/use.ts', 3, 8)).toEqual({
      range: { start: { line: 3, column: 7 }, end: { line: 3, column: 10 } },
      code: '(method) Cart.add(item: string): number',
      doc: 'Puts one in.',
      symbolId: 'src/cart.ts#Cart.add',
    });
    expect(await service.hover('src/use.ts', 3, 3)).toMatchObject({
      code: 'const cart: Cart',
      symbolId: 'src/cart.ts#cart',
    });
    expect(await service.hover('src/use.ts', 5, 1)).toBe(null);
    expect(await service.hover('nope.ts', 1, 0)).toBe(null);
  });
  it('finds where it was made and where it is used', async () => {
    const { service } = readProject(files);
    expect(await service.definition('src/use.ts', 3, 8)).toEqual([
      { path: 'src/cart.ts', range: { start: { line: 5, column: 2 }, end: { line: 5, column: 5 } } },
    ]);
    expect(await service.references('src/cart.ts', 5, 3)).toEqual([
      { path: 'src/cart.ts', range: { start: { line: 5, column: 2 }, end: { line: 5, column: 5 } } },
      { path: 'src/use.ts', range: { start: { line: 3, column: 7 }, end: { line: 3, column: 10 } } },
    ]);
  });
  it('sees text that is not saved yet', async () => {
    const { service } = readProject(files);
    await service.setDraft('src/use.ts', "import { cart } from './cart';\ncart.");
    const names = (await service.complete('src/use.ts', 2, 5)).map((c) => c.label);
    expect(names).toEqual(['add', 'items']);
    await service.setDraft('src/cart.ts', 'export const cart = { pour(cup: number) {} };\n');
    expect(await service.complete('src/use.ts', 2, 5)).toEqual([
      expect.objectContaining({ label: 'pour', kind: 'method', detail: '(cup: number) => void' }),
    ]);
    // The blueprint still shows what's saved.
    expect(await service.symbolAt('src/cart.ts', 1, 24)).toBe('src/cart.ts#cart.pour');
    expect((await service.get()).symbols['src/cart.ts#Cart.add']).toBeDefined();
    await service.setDraft('src/cart.ts', null);
    expect((await service.complete('src/use.ts', 2, 5)).map((c) => c.label)).toEqual(['add', 'items']);
  });
  it('offers names that fit what was typed, best first', async () => {
    const { service } = readProject(files);
    await service.setDraft('src/use.ts', "import { cart } from './cart';\nconst cartoon = 1;\nca");
    const found = await service.complete('src/use.ts', 3, 2);
    expect(found.slice(0, 2).map((c) => c.label)).toEqual(['cart', 'cartoon']);
    expect(found.length).toBeLessThan(200);
  });
  it('underlines real problems with the settings of the project', async () => {
    const p = readProject({
      ...files,
      'src/bad.ts':
        "import { cart } from './cart';\nimport { gone } from './nowhere';\ncart.add(3);\nexport const x: string = undefined;\nconst unused = 1;\nmissing();\n",
    });
    const found = await p.service.diagnostics('src/bad.ts');
    expect(found.map((d) => `${d.range.start.line} ${d.severity} ${d.code}`).sort()).toEqual([
      '2 error 2307',
      '2 hint 6133',
      '3 error 2345',
      '4 error 2322',
      '5 hint 6133',
      '6 error 2304',
    ]);
    expect(await p.service.diagnostics('src/use.ts')).toEqual([]);
    await p.write({ 'src/use.ts': 'export function use( {' });
    expect((await p.service.diagnostics('src/use.ts'))[0]).toMatchObject({
      severity: 'error',
      source: 'TypeScript',
    });
  });
  it('stays quiet about packages when nothing is installed', async () => {
    const { service } = readProject({
      ...files,
      'src/App.tsx': `import { useState } from 'react';
interface Props { tea: string }
export function App() {
  const [teas, setTeas] = useState<string[]>([]);
  return <ul onClick={(e) => setTeas([e.type])}>{teas.map((tea) => <Tin key={tea} tea={tea} />)}{process.env.X}</ul>;
}
function Tin({ tea }: Props) { return <li>{tea}</li>; }
`,
    });
    expect(await service.diagnostics('src/App.tsx')).toEqual([]);
  });
  it('uses installed packages when there are some', async () => {
    const disk: Record<string, string> = {
      '/work/app/node_modules/tea/package.json': '{ "name": "tea", "types": "index.d.ts" }',
      '/work/app/node_modules/tea/index.d.ts':
        'export interface Pot { pour(cups: number): string }\nexport declare function pot(): Pot;',
      '/work/node_modules/@types/node/package.json': '{ "name": "@types/node" }',
      '/work/node_modules/@types/node/index.d.ts': 'declare const process: { cwd(): string };',
    };
    const { service } = readProject(
      {
        'a.ts':
          "import { pot } from 'tea';\nimport { no } from 'not-here';\nexport const a = pot().pour(2);\nprocess.cwd();\n",
      },
      {
        root: '/work/app',
        outside: {
          read: (path) => disk[path],
          fileExists: (path) => path in disk,
          folderExists: (path) => Object.keys(disk).some((file) => file.startsWith(`${path}/`)),
          folders: (path) => [
            ...new Set(
              Object.keys(disk)
                .filter((file) => file.startsWith(`${path}/`))
                .map((file) => file.slice(path.length + 1).split('/'))
                .filter((parts) => parts.length > 1)
                .map((parts) => parts[0] ?? ''),
            ),
          ],
          realPath: (path) => path,
        },
      },
    );
    expect(await service.hover('a.ts', 3, 24)).toMatchObject({
      code: '(method) Pot.pour(cups: number): string',
    });
    expect((await service.diagnostics('a.ts')).map((d) => `${d.range.start.line} ${d.code}`)).toContain(
      '2 2307',
    );
    expect((await service.diagnostics('a.ts')).filter((d) => d.range.start.line === 4)).toEqual([]);
    expect(await service.definition('a.ts', 3, 24)).toEqual([
      expect.objectContaining({ path: 'node_modules/tea/index.d.ts' }),
    ]);
  });
  it('finds uses in other packages with other settings', async () => {
    const { service } = readProject({
      'packages/a/tsconfig.json': '{}',
      'packages/a/package.json': '{ "name": "a" }',
      'packages/a/src/index.ts': 'export function brew() {}\n',
      'packages/b/tsconfig.json': '{}',
      'packages/b/main.ts': "import { brew } from 'a';\nbrew();\n",
    });
    expect(await service.references('packages/a/src/index.ts', 1, 18)).toEqual([
      {
        path: 'packages/a/src/index.ts',
        range: { start: { line: 1, column: 16 }, end: { line: 1, column: 20 } },
      },
      { path: 'packages/b/main.ts', range: { start: { line: 2, column: 0 }, end: { line: 2, column: 4 } } },
    ]);
  });
  it('knows Python from the graph', async () => {
    const { service } = readProject({
      'shop.py': 'class Shop:\n    """Sells tea."""\n    def add(self, item): pass\n',
      'main.py': 'from shop import Shop\ndef main():\n    Shop().add(1)\n',
      'bad.py': 'def (:\n',
    });
    expect(await service.definition('main.py', 3, 12)).toEqual([
      { path: 'shop.py', range: { start: { line: 3, column: 8 }, end: { line: 3, column: 11 } } },
    ]);
    expect(await service.hover('main.py', 3, 6)).toMatchObject({
      code: 'class Shop',
      doc: 'Sells tea.',
      symbolId: 'shop.py#Shop',
    });
    expect(await service.references('shop.py', 3, 9)).toHaveLength(2);
    expect(await service.diagnostics('bad.py')).toHaveLength(1);
    expect(await service.complete('main.py', 3, 4)).toEqual([]);
  });
});
