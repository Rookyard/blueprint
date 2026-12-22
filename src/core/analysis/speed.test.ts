/**
 * How long reading takes. Left out of normal runs, because a busy computer would make it fail.
 *   BENCH=1 npx vitest run src/core/analysis/speed.test.ts --silent=false
 *   BENCH=/path/to/a/project npx vitest run ...
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GraphDelta } from '../../shared';
import { Emitter } from '../emitter';
import { toBytes, toText } from '../platform';
import { MemoryFolder } from '../platform/memory';
import { GraphService } from './service';

const bench = process.env.BENCH ?? '';

function fromDisk(roots: string[]) {
  const files: Record<string, string> = {};
  for (const root of roots) {
    const name = path.basename(root) === 'src' ? path.basename(path.dirname(root)) : path.basename(root);
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      const full = path.join(entry.parentPath, entry.name);
      if (!entry.isFile() || !/\.([cm]?[jt]sx?|json|py)$/.test(entry.name)) continue;
      files[`${name}/${path.relative(root, full).replaceAll('\\', '/')}`] = readFileSync(full, 'utf8');
    }
  }
  return files;
}
/** 2,000 files in 40 folders that call each other. */
function madeUp() {
  const files: Record<string, string> = { 'tsconfig.json': '{ "compilerOptions": { "strict": true } }' };
  for (let i = 0; i < 2000; i++) {
    const others = [i + 1, i + 7, (i * 13) % 2000].filter((n) => n < 2000 && n !== i);
    files[`src/part${i % 40}/file${i}.ts`] = `${others
      .map((n) => `import { make${n}, type Thing${n} } from '../part${n % 40}/file${n}';`)
      .join('\n')}
/** Thing number ${i}. */
export interface Thing${i} { id: string; count: number; next?: Thing${others[0] ?? i} }
export class Store${i} {
  private items: Thing${i}[] = [];
  add(item: Thing${i}): void { this.items.push(item); this.sort(); }
  sort(): void { this.items.sort((a, b) => a.count - b.count); }
}
export function make${i}(count: number): Thing${i} {
  const store = new Store${i}();
  store.add({ id: 'a${i}', count });
  if (count > 3) return { id: 'x', count: 0 };
  ${others.map((n) => `const t${n}: Thing${n} = make${n}(count + 1);`).join('\n  ')}
  return { id: String(count), count${others[0] === undefined ? '' : `, next: t${others[0]}`} };
}
`;
  }
  return files;
}

async function measure(name: string, files: Record<string, string>, leaf: string, hub: string) {
  const folder = new MemoryFolder(name, files);
  const emitter = new Emitter();
  let start = performance.now();
  const seen: Array<{ at: number; delta: GraphDelta }> = [];
  emitter.on('graph:changed', (delta) => seen.push({ at: performance.now() - start, delta }));
  const service = new GraphService(folder, async () => folder.paths(), emitter);
  const graph = await service.get();
  const ready = performance.now() - start;
  const boxes = seen.find(({ delta }) => Object.keys(delta.symbols).length > 0)?.at ?? 0;
  const half =
    seen.find(({ delta }) => (delta.progress?.done ?? 0) * 2 >= (delta.progress?.total ?? 1) - 1)?.at ?? 0;
  const wires = seen.find(({ delta }) => Object.keys(delta.wires).length > 0)?.at ?? 0;

  const change = async (file: string, edit: (text: string) => string) => {
    const text = toText((await folder.read(file)) ?? new Uint8Array());
    await folder.write(file, toBytes(edit(text)));
    seen.length = 0;
    start = performance.now();
    await service.filesChanged([file]);
    const all = performance.now() - start;
    return `${(seen[0]?.at ?? 0).toFixed(0)} ms, settled after ${all.toFixed(0)} ms`;
  };
  const time = async (work: () => Promise<unknown>) => {
    const at = performance.now();
    await work();
    return `${(performance.now() - at).toFixed(1)} ms`;
  };
  const inside = (text: string) => text.replace(/\) *(: *[\w<>[\]]+)? *\{\n/, (m) => `${m}  void 0;\n`);
  const text = toText((await folder.read(leaf)) ?? new Uint8Array());
  const lines = {
    files: Object.keys(graph.files).length,
    boxes: Object.keys(graph.symbols).length,
    wires: Object.keys(graph.wires).length,
    'first boxes after': `${boxes.toFixed(0)} ms`,
    'all boxes after': `${half.toFixed(0)} ms`,
    'first wires after': `${wires.toFixed(0)} ms`,
    'ready after': `${ready.toFixed(0)} ms`,
    'edit inside a function': await change(leaf, inside),
    'edit again': await change(leaf, inside),
    'new function in a leaf': await change(leaf, (t) => `${t}\nexport const fresh = () => 1;\n`),
    'new function in a file many use': await change(hub, (t) => `${t}\nexport const fresh = () => 1;\n`),
    'edit inside a file many use': await change(hub, inside),
    'read text while typing': await time(() => service.parseText(leaf, `${text}\n`)),
    'first hover': await time(() => service.hover(leaf, 2, 10)),
    'next hover': await time(() => service.hover(leaf, 3, 10)),
    'hover after typing': await time(async () => {
      await service.setDraft(leaf, `${text}\n// x`);
      await service.hover(leaf, 2, 10);
    }),
    complete: await time(() => service.complete(leaf, 5, 3)),
    diagnostics: await time(() => service.diagnostics(leaf)),
  };
  console.log(name, lines);
  return { ready };
}

describe.skipIf(!bench)('speed', () => {
  it('reads real projects', async () => {
    if (existsSync(bench)) {
      const files = fromDisk([bench]);
      const [some = ''] = Object.keys(files).filter((f) => /\.[jt]sx?$/.test(f));
      await measure(bench, files, some, some);
      return;
    }
    const modules = path.resolve('node_modules');
    const real = fromDisk([
      path.join(modules, 'happy-dom/src'),
      path.join(modules, 'zod/src'),
      path.join(modules, '@xterm/xterm/src'),
      path.join(modules, 'ajv/lib'),
    ]);
    const { ready } = await measure(
      'happy-dom, zod, xterm and ajv',
      real,
      'happy-dom/nodes/element/Element.ts',
      'happy-dom/PropertySymbol.ts',
    );
    expect(ready).toBeLessThan(120_000);
    await measure('2,000 made-up files', madeUp(), 'src/part0/file0.ts', 'src/part8/file8.ts');
  }, 300_000);
});
