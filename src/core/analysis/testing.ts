/** Small projects in memory, and short ways to say what the graph should hold. For tests. */
import type { GraphDelta } from '../../shared';
import { Emitter } from '../emitter';
import { toBytes } from '../platform';
import { MemoryFolder } from '../platform/memory';
import { type GraphOptions, GraphService } from './service';

export function readProject(files: Record<string, string>, options: GraphOptions = {}) {
  const folder = new MemoryFolder('test', files);
  const emitter = new Emitter();
  const deltas: GraphDelta[] = [];
  emitter.on('graph:changed', (delta) => deltas.push(delta));
  const service = new GraphService(folder, async () => folder.paths(), emitter, options);
  return {
    folder,
    service,
    deltas,
    /** `a.ts#start calls b.ts#go`, with `?` at the end when it's only likely. */
    async wires(): Promise<string[]> {
      const graph = await service.get();
      return Object.values(graph.wires)
        .map((w) => `${w.from} ${w.kind} ${w.to}${w.certainty === 'likely' ? ' ?' : ''}`)
        .sort();
    },
    async boxes(): Promise<string[]> {
      const graph = await service.get();
      return Object.values(graph.symbols)
        .filter((s) => s.kind !== 'file')
        .map((s) => `${s.kind} ${s.id}`);
    },
    async write(changes: Record<string, string | null>) {
      for (const [path, text] of Object.entries(changes)) {
        if (text === null) await folder.remove(path);
        else await folder.write(path, toBytes(text));
      }
      deltas.length = 0;
      await service.filesChanged(Object.keys(changes));
      return deltas;
    },
  };
}
export const wiresOf = (files: Record<string, string>, options?: GraphOptions) =>
  readProject(files, options).wires();
export const boxesOf = (files: Record<string, string>) => readProject(files).boxes();
