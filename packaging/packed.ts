import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';

const ENDING = '?packed';
/** With the path written so that no tool takes it for a file it knows, or for a package to leave alone. */
const OURS = '\0packed:';

/**
 * `import grammar from './grammar.wasm?packed'` gives the file as text, made small with gzip first.
 * Grammars are mostly long tables of zeros: 45 MB of them become 5 MB. `src/core/analysis/assets.ts`
 * unpacks one when it's first needed. While someone is working on the app, or a test runs, packing
 * quickly matters more than packing small.
 */
export function packed(): Plugin {
  let level = 1;
  return {
    name: 'packed',
    enforce: 'pre',
    configResolved(config) {
      level = config.command === 'build' ? 9 : 1;
    },
    resolveId(source, importer) {
      if (!source.endsWith(ENDING) || !importer) return null;
      const file = path.resolve(path.dirname(importer), source.slice(0, -ENDING.length));
      return OURS + encodeURIComponent(file);
    },
    load(id) {
      if (!id.startsWith(OURS)) return null;
      const bytes = readFileSync(decodeURIComponent(id.slice(OURS.length)));
      return `export default ${JSON.stringify(gzipSync(bytes, { level }).toString('base64'))};`;
    },
  };
}
