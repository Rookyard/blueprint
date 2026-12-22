import { describe, expect, it } from 'vitest';
import { friendlyName, makeAreas } from './areas';

const show = (paths: string[]) => makeAreas(paths).map((area) => `${area.name}: ${area.files.length}`);
const many = (folder: string, count: number, name = 'file') =>
  Array.from({ length: count }, (_, i) => `${folder}/${name}${String.fromCharCode(97 + (i % 26))}${i}.ts`);

describe('areas', () => {
  it('names the folders of an app', () => {
    expect(
      show([
        'src/App.tsx',
        'src/main.tsx',
        'src/components/Shelf.tsx',
        'src/components/Tin.tsx',
        'src/hooks/useTimer.ts',
        'src/lib/clock.ts',
        'src/data/teas.ts',
        'src/lib/clock.test.ts',
        'tests/e2e/app.ts',
        'vite.config.ts',
        'tools/import.py',
      ]),
    ).toEqual([
      'App: 2',
      'Components: 2',
      'Data: 1',
      'Hooks: 1',
      'Library: 1',
      'Tools: 1',
      'Tests: 2',
      'Project setup: 1',
    ]);
  });
  it('names packages after what they are, not after src', () => {
    expect(
      show([
        ...many('packages/cart/src', 4),
        ...many('packages/user-profile/src', 3),
        ...many('packages/ui/src/buttons', 3),
        ...many('packages/ui/src/fields', 3),
        ...many('apps/web/src', 5),
      ]),
    ).toEqual(['Web: 5', 'Cart: 4', 'Interface: 6', 'User profile: 3']);
  });
  it('knows how Go and Java lay things out', () => {
    const names = (paths: string[]) => makeAreas(paths).map((area) => `${area.name} ${area.files.length}`);
    expect(
      names([
        'main.go',
        'internal/api/api.go',
        'internal/store/store.go',
        'internal/store/netrc.go',
        'cmd/shop/main.go',
        'cmd/admin/main.go',
        'internal/api/api_test.go',
      ]),
    ).toEqual(['Main files 1', 'Commands 2', 'API 1', 'State 2', 'Tests 1']);
    const folders = Array.from({ length: 20 }, (_, i) => `kind${String.fromCharCode(97 + i)}`);
    const big = folders.flatMap((folder) =>
      [1, 2, 3].map((n) => `src/main/java/com/shop/react/${folder}/T${n}.java`),
    );
    const areas = names([...big, 'src/main/java/com/shop/yoga/A.java', 'src/main/java/com/shop/yoga/B.java']);
    expect(areas).toHaveLength(12);
    expect(areas).toContain('Other react 30');
    expect(areas).toContain('Yoga 2');
  });
  it('tells two folders with the same name apart', () => {
    const names = makeAreas([
      ...many('apps/web/src/components', 9),
      ...many('apps/web/src/pages', 9),
      ...many('apps/admin/src/components', 9),
      ...many('apps/admin/src/pages', 9),
    ]).map((area) => area.name);
    expect(names).toEqual(['Admin, components', 'Admin, pages', 'Web, components', 'Web, pages']);
  });
  it('never makes one pile, and never more than twelve', () => {
    for (const paths of [
      many('src', 40),
      many('', 30).map((p) => p.slice(1)),
      ['a.ts', 'b.ts'],
      Array.from({ length: 60 }, (_, i) => `src/features/f${i}/index.ts`),
      Array.from({ length: 300 }, (_, i) => `src/d${i % 30}/e${i % 7}/f${i}.ts`),
      [...many('src/one', 200), 'src/two/a.ts'],
    ]) {
      const areas = makeAreas(paths);
      expect(areas.length).toBeGreaterThanOrEqual(2);
      expect(areas.length).toBeLessThanOrEqual(12);
      expect(areas.flatMap((a) => a.files).sort()).toEqual([...paths].sort());
      expect(new Set(areas.map((a) => a.id)).size).toBe(areas.length);
      expect(new Set(areas.map((a) => a.name)).size).toBe(areas.length);
    }
    expect(makeAreas([])).toEqual([]);
    expect(makeAreas(['a.ts'])).toHaveLength(1);
  });
  it('writes names the way people do', () => {
    expect(friendlyName('userProfile')).toBe('User profile');
    expect(friendlyName('pdf-export')).toBe('PDF export');
    expect(friendlyName('HTTPClient')).toBe('HTTP client');
    expect(friendlyName('utils')).toBe('Utilities');
    expect(friendlyName('_private')).toBe('Private');
  });
});
