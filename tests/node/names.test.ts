import { readdirSync } from 'node:fs';
import { expect, test } from 'vitest';

/** `Rows.tsx` next to `rows.ts` works on Linux. On Windows both are "./Rows", and the build breaks. */
test('no two files differ only in letter case, or in their ending after that', () => {
  const files = ['src', 'tests', 'scripts', 'packaging'].flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((name) => `${folder}/${name}`),
  );
  const seen = new Map<string, string>();
  const clashes: string[] = [];
  for (const file of files.filter((f) => /\.(tsx?|m?js|json|css)$/.test(f))) {
    const name = file.replace(/\.\w+$/, '').toLowerCase();
    const other = seen.get(name);
    if (other) clashes.push(`${other} and ${file}`);
    seen.set(name, file);
  }
  expect(clashes).toEqual([]);
});
