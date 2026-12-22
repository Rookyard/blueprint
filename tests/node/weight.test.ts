/** What has to be loaded before the window can show anything. Heavy packages wait until they're needed. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const src = path.resolve(import.meta.dirname, '../../src');
const fileFor = (at: string) =>
  [at, `${at}.ts`, `${at}.tsx`, path.join(at, 'index.ts'), path.join(at, 'index.tsx')].find(
    (file) => /\.tsx?$/.test(file) && existsSync(file),
  );

/** Every package that comes along with a file, and the files that ask for it. `import()` doesn't count. */
function loadedWith(entry: string): Map<string, string[]> {
  const packages = new Map<string, string[]>();
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, what = '', name = ''] of text.matchAll(
      /^(?:import|export)\s+(?:([^'";]*?)\s+from\s+)?'([^']+)'/gm,
    )) {
      // Types are gone once the code is built.
      if (/^type\b/.test(what)) continue;
      const names = /^\{([\s\S]*)\}$/
        .exec(what)?.[1]
        ?.split(',')
        .filter((n) => n.trim());
      if (names?.every((n) => /^\s*type\s/.test(n))) continue;
      if (name.startsWith('.')) {
        const next = fileFor(path.resolve(path.dirname(file), name));
        if (next) visit(next);
      } else packages.set(name, [...(packages.get(name) ?? []), path.relative(src, file)]);
    }
  };
  visit(path.join(src, entry));
  return packages;
}

it('starts the program without the TypeScript compiler, which only the code reader needs', () => {
  const packages = loadedWith('main/index.ts');
  expect(packages.has('electron')).toBe(true);
  expect(packages.get('typescript-api')).toBeUndefined();
  expect(packages.get('web-tree-sitter')).toBeUndefined();
  // The check itself works: the code reader does load it.
  expect(loadedWith('main/analysis/reader.ts').has('typescript-api')).toBe(true);
});

it('starts the window without what only a project needs', () => {
  const packages = loadedWith('renderer/main.tsx');
  expect(packages.has('react-dom/client')).toBe(true);
  // Let a new screen in with `later()` from `workspace/later.tsx`, and it stays this way.
  for (const heavy of ['@xterm/xterm', '@xterm/addon-webgl', '@xyflow/react']) {
    expect(packages.get(heavy), heavy).toBeUndefined();
  }
});
