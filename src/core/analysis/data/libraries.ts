/// <reference types="vite/types/importMeta.d.ts" />
/**
 * TypeScript's own descriptions of the language and the browser (`lib.es2023.d.ts`, `lib.dom.d.ts`),
 * built in as text. Loaded only when a project is read.
 */
const files = import.meta.glob(
  [
    '../../../../node_modules/typescript-api/lib/lib.*.d.ts',
    '!**/lib.webworker*.d.ts',
    '!**/lib.scripthost.d.ts',
  ],
  { query: '?raw', import: 'default', eager: true, exhaustive: true },
) as Record<string, string>;

export const libraries = new Map(
  Object.entries(files).map(([path, text]) => [path.slice(path.lastIndexOf('/') + 1), text]),
);
