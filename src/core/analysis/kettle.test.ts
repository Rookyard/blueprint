import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Emitter } from '../emitter';
import { MemoryFolder } from '../platform/memory';
import { GraphService } from './service';

const root = path.resolve('resources/sample/kettle');
const files = Object.fromEntries(
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .map((file) => [path.relative(root, file).replaceAll('\\', '/'), readFileSync(file, 'utf8')]),
);

describe('the practice project', () => {
  it('connects everything', async () => {
    const folder = new MemoryFolder('kettle', files);
    const service = new GraphService(folder, async () => folder.paths(), new Emitter());
    const t = performance.now();
    const graph = await service.get();
    console.log(performance.now() - t);
    console.log(
      Object.keys(graph.symbols)
        .map(
          (id) =>
            `${graph.symbols[id]?.kind} ${id} | ${graph.symbols[id]?.signature} | ${graph.symbols[id]?.doc ?? ''}`,
        )
        .join('\n'),
    );
    console.log(
      Object.values(graph.wires)
        .map(
          (w) =>
            `${w.from.replace('src/', '')} ${w.kind} ${w.to.replace('src/', '')} ${w.certainty === 'likely' ? '(likely)' : ''} ${w.sites.length}`,
        )
        .join('\n'),
    );
    console.log(graph.areas.map((a) => `${a.name}: ${a.files.join(' ')}`).join('\n'));
    console.log(
      Object.values(graph.files)
        .map((f) => `${f.path}: ${f.imports.join(' ')} | ${f.packages} ${f.problem ?? ''}`)
        .join('\n'),
    );
    expect(graph.status).toBe('ready');
  });
});
