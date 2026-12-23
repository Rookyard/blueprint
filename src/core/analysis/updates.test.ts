import { describe, expect, it } from 'vitest';
import type { GraphDelta, ProjectGraph } from '../../shared';
import { applyDelta, emptyGraph } from './store';
import { readProject } from './testing';

const names = (deltas: GraphDelta[]) => ({
  files: deltas.flatMap((d) => Object.keys(d.files)),
  symbols: deltas.flatMap((d) => Object.keys(d.symbols)),
  wires: deltas.flatMap((d) => Object.keys(d.wires)),
});
const files = {
  'a.ts': "import { b } from './b';\nexport function a(): void {\n  b();\n}\nexport function last() {}\n",
  'b.ts': 'export function b(): number {\n  return 1;\n}\n',
  'c.ts': "import { a } from './a';\nexport const c = () => a();\n",
};

describe('following changes', () => {
  it('sends only what is different', async () => {
    const p = readProject(files);
    await p.service.get();
    expect(names(await p.write({ 'b.ts': files['b.ts'].replace('1', '2') }))).toEqual({
      files: [],
      symbols: ['b.ts#b'],
      wires: [],
    });
    expect(await p.write({ 'b.ts': files['b.ts'].replace('1', '2') })).toEqual([]);
    // Two lines further down: the places move, nothing else does.
    expect(names(await p.write({ 'a.ts': files['a.ts'].replace('  b();', '  b();\n\n') }))).toEqual({
      files: ['a.ts'],
      symbols: ['a.ts#a', 'a.ts#last'],
      wires: [],
    });
  });
  it('ends up the same as reading from the start', async () => {
    const p = readProject(files);
    let copy: ProjectGraph = emptyGraph();
    const follow = (deltas: GraphDelta[]) => {
      for (const delta of deltas) copy = applyDelta(copy, delta);
    };
    await p.service.get();
    follow(p.deltas);
    const steps: Array<Record<string, string | null>> = [
      { 'b.ts': null },
      { 'b.ts': "export const other = 1;\nexport { a as b } from './a';" },
      { 'd/index.ts': "import { c } from '../c';\nexport class D { go() { c(); } }" },
      { 'c.ts': "import { D } from './d';\nexport const c = () => new D().go();" },
      { 'b.ts': files['b.ts'], 'a.ts': `// moved\n${files['a.ts']}` },
      { 'd/index.ts': 'export class D { go(): void { this.stop(); } stop() {} }' },
      { 'x.py': 'def go(): pass\ngo()' },
      { 'x.py': null },
    ];
    for (const step of steps) {
      follow(await p.write(step));
      const fresh = readProject(
        Object.fromEntries(
          await Promise.all(
            p.folder
              .paths()
              .map(async (path) => [path, new TextDecoder().decode((await p.folder.read(path))!)]),
          ),
        ),
      );
      const { version: _v, ...now } = await p.service.get();
      const { version: _w, ...wanted } = await fresh.service.get();
      const { version: _x, ...followed } = copy;
      expect(now).toEqual(wanted);
      expect(followed).toEqual(wanted);
    }
  });
  it('connects a file that arrives later, and lets go of one that leaves', async () => {
    const p = readProject({ 'a.ts': "import { b } from './b';\nexport const a = () => b();" });
    expect(await p.wires()).toEqual([]);
    await p.write({ 'b.ts': 'export const b = () => 1;' });
    expect(await p.wires()).toEqual(['a.ts#a calls b.ts#b']);
    await p.write({ 'b.ts': null });
    expect(await p.wires()).toEqual([]);
    expect((await p.service.get()).files['a.ts']?.imports).toEqual([]);
  });
  it('notices changes that reach further than one import', async () => {
    const p = readProject({
      'make.ts':
        'export class One { go() {} }\nexport class Two { go() {} }\nexport const make = () => new One();',
      'pass.ts': "import { make } from './make';\nexport const pass = () => make();",
      'use.ts': "import { pass } from './pass';\nexport const use = () => pass().go();",
    });
    expect(await p.wires()).toContain('use.ts#use calls make.ts#One.go');
    await p.write({
      'make.ts':
        'export class One { go() {} }\nexport class Two { go() {} }\nexport const make = () => new Two();',
    });
    expect(await p.wires()).toContain('use.ts#use calls make.ts#Two.go');
  });
  it('keeps the last good version while code is half written', async () => {
    const p = readProject(files);
    const before = await p.service.get();
    await p.write({ 'a.ts': 'export function a() { if (' });
    const during = await p.service.get();
    expect(during.symbols).toEqual(before.symbols);
    expect(during.wires).toEqual(before.wires);
    expect(during.files['a.ts']?.problem).toMatch(/^Line 1: /);
    await p.write({ 'a.ts': files['a.ts'] });
    expect((await p.service.get()).files).toEqual(before.files);
  });
  it('draws the first function in a new file, also with a typo behind it', async () => {
    const p = readProject({ 'hello.ts': '', 'hello.py': '' });
    await p.service.get();
    await p.write({
      'hello.ts': 'export function hello() {\n  return 1;\n}\n\n}',
      'hello.py': 'def hello():\n    return 1\n\n)',
    });
    const { files, symbols } = await p.service.get();
    expect(Object.keys(symbols)).toEqual(expect.arrayContaining(['hello.ts#hello', 'hello.py#hello']));
    expect(files['hello.ts']?.problem).toMatch(/^Line 5: /);
  });
  it('follows folders that are moved or removed as one', async () => {
    const p = readProject({
      'lib/x/a.ts': 'export const a = 1;',
      'b.ts': "import { a } from './lib/x/a';\nexport const b = () => a;",
    });
    await p.service.get();
    await p.folder.move('lib', 'core');
    await p.service.filesChanged(['lib', 'core', 'b.ts']);
    expect(Object.keys((await p.service.get()).files).sort()).toEqual(['b.ts', 'core/x/a.ts']);
  });
  it('reads config changes', async () => {
    const p = readProject({
      'tsconfig.json': '{}',
      'src/lib/a.ts': 'export const a = () => 1;',
      'src/b.ts': "import { a } from 'lib/a';\nexport const b = () => a();",
    });
    expect(await p.wires()).toEqual([]);
    await p.write({ 'tsconfig.json': '{ "compilerOptions": { "baseUrl": "src" } }' });
    expect(await p.wires()).toEqual(['src/b.ts#b calls src/lib/a.ts#a']);
  });
  it('leaves out what tools made and what git ignores', async () => {
    const p = readProject({
      '.gitignore': 'generated/\n*.gen.ts',
      'src/a.ts': 'export const a = 1;',
      'src/b.gen.ts': 'export const b = 1;',
      'generated/c.ts': 'export const c = 1;',
      'dist/a.js': 'var a = 1;',
      'node_modules/x/index.js': 'var x = 1;',
      'src/big.js': `var a = "${'x'.repeat(40_000)}";`,
      'src/old.min.js': 'var a=1',
    });
    const graph = await p.service.get();
    expect(Object.keys(graph.files)).toEqual(['src/a.ts', 'src/big.js']);
    expect(graph.files['src/big.js']).toMatchObject({
      symbols: [],
      problem: expect.stringContaining('made by a tool'),
    });
    expect(await p.write({ 'dist/b.js': 'var b = 2;', 'generated/d.ts': 'export const d = 1;' })).toEqual([]);
  });
  it('lists what there is no room for, tests first', async () => {
    const text = `export const x = '${'a'.repeat(900)}';`;
    const p = readProject(
      { 'a.test.ts': text, 'b.ts': text, 'c.ts': "import { x } from './b';\nexport const c = x;" },
      { mostText: 1200 },
    );
    const graph = await p.service.get();
    expect(Object.keys(graph.symbols).sort()).toEqual(['b.ts#x', 'c.ts#c']);
    expect(graph.files['a.test.ts']?.problem).toContain('only listed');
    await p.write({ 'b.ts': 'export const x = 1;' });
    await p.write({ 'a.test.ts': `${text}\n` });
    expect((await p.service.get()).symbols['a.test.ts#x']).toBeDefined();
  });
  it('says how far it is, early', async () => {
    const many = Object.fromEntries(
      Array.from({ length: 400 }, (_, i) => [
        `src/f${i}.ts`,
        `import { f${i + 1} } from './f${i + 1}';\nexport function f${i}(x: number): number {\n  return f${i + 1}(x);\n}`,
      ]),
    );
    const p = readProject(many);
    const graph = await p.service.get();
    const reading = p.deltas.filter((d) => d.status === 'reading');
    expect(reading[0]?.progress).toEqual({ done: 0, total: 400 });
    expect(reading[0]?.areas?.length).toBeGreaterThan(0);
    expect(p.deltas.at(-1)?.status).toBe('ready');
    expect(p.deltas.map((d) => d.version)).toEqual(p.deltas.map((_, i) => i + 1));
    expect(Object.keys(graph.wires)).toHaveLength(399);
  });
  it('answers questions about places', async () => {
    const p = readProject({ 'a.ts': 'class A {\n  go() { const x = 1; }\n}\n\nconst b = 1;' });
    expect(await p.service.symbolAt('a.ts', 2, 12)).toBe('a.ts#A.go');
    expect(await p.service.symbolAt('a.ts', 1, 3)).toBe('a.ts#A');
    expect(await p.service.symbolAt('a.ts', 4, 0)).toBe(null);
    expect(await p.service.symbolAt('nope.ts', 1, 0)).toBe(null);
    await p.service.setDraft('a.ts', '\n\nfunction fresh() {}');
    expect(await p.service.symbolAt('a.ts', 3, 3)).toBe('a.ts#fresh');
    await p.service.setDraft('a.ts', null);
    expect(await p.service.symbolAt('a.ts', 1, 3)).toBe('a.ts#A');
    expect((await p.service.parseText('a.ts', 'const go = () => 1')).map((s) => s.id)).toEqual(['a.ts#go']);
    expect((await p.service.parseText('a.py', 'def go(): pass')).map((s) => s.id)).toEqual(['a.py#go']);
    expect(await p.service.parseText('a.txt', 'a {}')).toEqual([]);
  });
});
