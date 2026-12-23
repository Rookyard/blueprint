/** Made-up projects for tests and for measuring. */
import type { ProjectGraph, Range, SymbolKind, SymbolNode, Wire, WireKind } from '../../../../shared';

const at = (line: number, column = 0): Range => ({
  start: { line, column },
  end: { line, column: column + 1 },
});

/** So many more files that a project isn't small, and starts with its areas. */
export const OTHERS = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`src/other/file${i}.ts`, '']));

/** `makeGraph({ 'src/a.ts': 'one two:hook Three:component' }, ['one>two', 'two>Three renders 12'])` */
export function makeGraph(files: Record<string, string>, wires: string[] = []): ProjectGraph {
  const graph: ProjectGraph = { version: 1, status: 'ready', files: {}, symbols: {}, wires: {}, areas: [] };
  const byName = new Map<string, string>();
  const folders = new Map<string, string[]>();
  for (const [path, names] of Object.entries(files)) {
    const symbols: string[] = [];
    names
      .split(' ')
      .filter(Boolean)
      .forEach((word, i) => {
        const [name = '', kind = 'function'] = word.split(':');
        const id = `${path}#${name}`;
        const parent = name.includes('.') ? `${path}#${name.slice(0, name.lastIndexOf('.'))}` : undefined;
        graph.symbols[id] = {
          id,
          name: name.split('.').pop() ?? name,
          kind: kind as SymbolKind,
          path,
          range: { start: { line: i * 10 + 1, column: 0 }, end: { line: i * 10 + 8, column: 0 } },
          nameRange: at(i * 10 + 1, 9),
          params: [],
          signature: `${name}()`,
          exported: true,
          async: false,
          lines: 8,
          parentId: parent,
          bodyHash: name,
        } satisfies SymbolNode;
        symbols.push(id);
        byName.set(name, id);
      });
    graph.files[path] = {
      path,
      language: 'typescript',
      lines: symbols.length * 10 + 1,
      symbols,
      imports: [],
      packages: [],
    };
    byName.set(path, path);
    const folder = path.includes('/') ? path.split('/').slice(0, 2).join('/') : '';
    const home = folder === path ? (path.split('/')[0] ?? '') : folder;
    folders.set(home, [...(folders.get(home) ?? []), path]);
  }
  wires.forEach((text, i) => {
    const [pair = '', kind = 'calls', line = String(i + 2), certainty = 'sure'] = text.split(' ');
    const [a = '', b = ''] = pair.split('>');
    const from = byName.get(a) ?? a;
    const to = byName.get(b) ?? b;
    const id = `${from}>${to}>${kind}`;
    const wire = graph.wires[id];
    if (wire) wire.sites.push(at(Number(line)));
    else {
      graph.wires[id] = {
        id,
        from,
        to,
        kind: kind as WireKind,
        sites: [at(Number(line))],
        certainty: certainty as Wire['certainty'],
      };
    }
  });
  graph.areas = [...folders].map(([folder, list]) => ({
    id: `area:${folder}`,
    name: folder.split('/').pop() || 'Project root',
    folder,
    files: list,
  }));
  return graph;
}

/** A project of any size that looks like a real one: many small files, a few used by everything. */
export function bigGraph(boxes: number, perFile = 8): ProjectGraph {
  const kinds: SymbolKind[] = [
    'function',
    'function',
    'component',
    'hook',
    'function',
    'value',
    'type',
    'class',
  ];
  const folders = [
    'screens',
    'parts',
    'hooks',
    'lib',
    'server',
    'data',
    'forms',
    'charts',
    'auth',
    'billing',
  ];
  const files: Record<string, string> = {};
  const names: string[] = [];
  let seed = 7;
  const random = (most: number) => {
    seed = (seed * 16807) % 2147483647;
    return seed % most;
  };
  for (let i = 0; i < boxes; i++) {
    const file = Math.floor(i / perFile);
    const folder = folders[file % folders.length];
    const deep = file % 3 === 0 ? `/group${Math.floor(file / 30) % 5}` : '';
    const path = `src/${folder}${deep}/file${file}.ts`;
    const name = `thing${i}`;
    files[path] = `${files[path] ?? ''} ${name}:${kinds[i % kinds.length]}`;
    names.push(name);
  }
  const wires: string[] = [];
  for (let i = 0; i < boxes; i++) {
    for (let n = random(5); n >= 0; n--) {
      const near = random(3) === 0 ? random(boxes) : Math.min(boxes - 1, i + 1 + random(perFile * 4));
      const hub = random(12) === 0 ? random(6) : near;
      if (hub !== i) wires.push(`thing${i}>thing${hub} calls ${i + n}`);
    }
  }
  return makeGraph(files, wires);
}
