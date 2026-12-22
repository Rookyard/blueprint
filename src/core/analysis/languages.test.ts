import { describe, expect, it } from 'vitest';
import { readingOrder } from './areas';
import { isMadeByTools } from './languages';

describe('which files count', () => {
  it('leaves out what a tool made or what was copied in, wherever it is', () => {
    for (const path of [
      'node_modules/a/index.js',
      'dist/index.js',
      'shop/elements/map/dist/index.js',
      'app/static/vue.esm-browser.js',
      'app/static/lang/de.umd.prod.js',
      'public/js/jquery-3.7.1.js',
      'app/static/vendor/chart.js',
      'src/third_party/zip/zip.c.ts',
    ]) {
      expect(isMadeByTools(path), path).toBe(true);
    }
  });
  it('keeps files that only sound like it', () => {
    for (const path of [
      'src/vendor/VendorList.tsx',
      'internal/dist/dist.go',
      'src/global.js',
      'webpack.prod.js',
      'src/react.ts',
      'src/vue-plugin.js',
      'src/build/plan.ts',
    ]) {
      expect(isMadeByTools(path), path).toBe(false);
    }
  });
  it('reads the project itself before its tools and tests', () => {
    const paths = ['.tools/a.ts', 'extensions/b.ts', 'scripts/c.ts', 'src/d.ts', 'src/d.test.ts'];
    expect(paths.sort((a, b) => readingOrder(a) - readingOrder(b))).toEqual([
      'src/d.ts',
      'extensions/b.ts',
      '.tools/a.ts',
      'scripts/c.ts',
      'src/d.test.ts',
    ]);
  });
});
