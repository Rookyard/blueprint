/** What a name in Ruby means, and how Rails turns one kind of name into another. */
import type { CommonProject, Place } from '../common';

/** In front of a name that's written from the top: `::Cart`. */
export const TOP = '::';

/** Constants are looked for around the place where they're written, from the inside out. Nothing has to be brought in. */
export function absolute(path: string[], { scope }: Place, project: CommonProject): string[] | undefined {
  const [first = '', ...rest] = path;
  if (first === TOP) return rest;
  if (!/^\p{Lu}/u.test(first)) return undefined;
  const around = [...scope.path, ...(scope.on?.path ?? [])];
  for (let i = around.length; i >= 0; i--) {
    const at = [...around.slice(0, i), first];
    if (project.isSpace(at) || project.kindsOf(at).length > 0) return [...at, ...rest];
  }
  // Nobody here made it, so whatever it can do is written somewhere else.
  return project.isMember(first) ? undefined : path;
}

/** `line_items` is `LineItem`, and `admin/carts` is `Admin`, `Carts`. */
export const typeName = (name: string): string[] =>
  name
    .split(/\/|::/)
    .filter(Boolean)
    .map((part) => part.replace(/(^|_)(\w)/g, (_, _before, letter: string) => letter.toUpperCase()));

const ODD: Record<string, string> = {
  people: 'person',
  children: 'child',
  men: 'man',
  women: 'woman',
  data: 'datum',
  media: 'medium',
  news: 'news',
  series: 'series',
  movies: 'movie',
  statuses: 'status',
  aliases: 'alias',
  indices: 'index',
};
export function single(name: string): string {
  const [, before = '', last = name] = /^(.*_)?([^_]+)$/.exec(name) ?? [];
  const odd = Object.hasOwn(ODD, last) ? ODD[last] : undefined;
  if (odd) return before + odd;
  const one = last
    .replace(/([^aeiou])ies$/, '$1y')
    .replace(/(ss|sh|ch|x|z)es$/, '$1')
    .replace(/([^s])s$/, '$1');
  return before + one;
}
