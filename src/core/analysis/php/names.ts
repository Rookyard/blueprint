/** What a name in PHP means: by the namespace of its file and what the file brings in with `use`. */
import type { CommonProject, Place } from '../common';

/** In front of a name that's written from the top: `\App\Cart`, and everything behind a `use`. */
export const TOP = '\\';

export const nameParts = (text: string): string[] => {
  const parts = text.replace(/\s+/g, '').split('\\').filter(Boolean);
  return text.startsWith('\\') ? [TOP, ...parts] : parts;
};

export function absolute(
  path: string[],
  { module, scope }: Place,
  project: CommonProject,
): string[] | undefined {
  const [first = '', ...rest] = path;
  if (first === TOP) return rest;
  if (first === '[]' || first === '') return [first];
  const space = scope.path.slice(0, scope.wall);
  if (first === 'namespace' && rest.length > 0) return [...space, ...rest];
  for (const { path: written, as, scope: at } of module.imports) {
    if (!written || (as ?? written[written.length - 1]) !== first) continue;
    if (at.wall === scope.wall && at.path.slice(0, at.wall).join('\\') === space.join('\\'))
      return [...written.slice(1), ...rest];
  }
  const here = [...space, ...path];
  // Functions and constants that aren't in this namespace are looked for outside of all of them.
  const isOpen =
    path.length === 1 &&
    space.length > 0 &&
    project.kindsOf(here).length === 0 &&
    project.kindsOf(path).some((kind) => kind === 'function' || kind === 'value');
  return isOpen ? path : here;
}
