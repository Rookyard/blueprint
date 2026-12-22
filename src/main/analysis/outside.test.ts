import fs from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { Resolver } from '../../core/analysis/typescript/resolve';
import { outsideFilesFor } from './outside';

afterEach(() => vi.restoreAllMocks());

/** Every path a disk function was asked about. */
function asked() {
  const paths: string[] = [];
  vi.spyOn(fs, 'statSync').mockImplementation(((path: string) => {
    paths.push(path);
    return undefined;
  }) as unknown as typeof fs.statSync);
  return paths;
}

it("never knocks on another computer because of a project's code", () => {
  const paths = asked();
  const outside = outsideFilesFor('C:\\work\\kettle');
  const resolver = new Resolver('C:/work/kettle', outside);
  for (const spec of ['\\\\evil\\share\\x', '//evil/share/x', 'react', '\\\\?\\UNC\\evil\\share\\x']) {
    resolver.resolve('src/a.ts', spec);
    resolver.typesFrom('C:/work/kettle/node_modules/a/index.d.ts', spec);
  }
  expect(paths.length).toBeGreaterThan(0);
  expect(paths.filter((path) => /^[\\/]{2}/.test(path))).toEqual([]);
  expect(outside.read('//evil/share/x.d.ts')).toBeUndefined();
  expect(outside.folders('\\\\evil\\share')).toEqual([]);
});

it('still works for a project on a network share', () => {
  const paths = asked();
  const outside = outsideFilesFor('\\\\NAS\\code\\kettle');
  outside.fileExists('//nas/code/kettle/node_modules/a/index.d.ts');
  outside.fileExists('//nas/code-other/x');
  outside.fileExists('//other/code/x');
  expect(paths).toEqual(['//nas/code/kettle/node_modules/a/index.d.ts']);
});
