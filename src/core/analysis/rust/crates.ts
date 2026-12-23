/** Which crate a file belongs to and what its module is called there, from `Cargo.toml` and its path. */
import { folderOf, type ProjectPath } from '../../../shared';
import type { CommonProject, Place } from '../common';

interface Crate {
  name: string;
  folder: string;
}

function cratesIn(project: CommonProject): Crate[] {
  const known = project.notes.get('rust') as Crate[] | undefined;
  if (known) return known;
  const crates: Crate[] = [];
  for (const [path, text] of project.configs) {
    if (!/(^|\/)Cargo\.toml$/.test(path)) continue;
    // `[lib]` can give it another name than the package has.
    const named = (table: string) =>
      new RegExp(`^\\s*\\[${table}\\][^[]*?^\\s*name\\s*=\\s*["']([^"']+)`, 'm').exec(text)?.[1];
    const name = named('lib') ?? named('package');
    if (name) crates.push({ name: name.replaceAll('-', '_'), folder: folderOf(path) });
  }
  crates.sort((a, b) => b.folder.length - a.folder.length);
  project.notes.set('rust', crates);
  return crates;
}

/** `src/cart/item.rs` in the crate `shop` is `shop`, `cart`, `item`. Tests and examples are crates of their own. */
export function moduleOf(path: ProjectPath, project: CommonProject): string[] {
  const notes = `rust:${path}`;
  const known = project.notes.get(notes) as string[] | undefined;
  if (known) return known;
  const crate = cratesIn(project).find(({ folder }) => folder === '' || path.startsWith(`${folder}/`));
  const inside = crate?.folder ? path.slice(crate.folder.length + 1) : path;
  const name = crate?.name ?? 'crate';
  const parts = inside.replace(/\.rs$/, '').split('/');
  let found: string[];
  const own = /^(tests|examples|benches|src\/bin)\//.exec(inside)?.[1];
  if (own) found = [`${name}:${own}`, ...parts.slice(own.split('/').length)];
  else if (inside === 'build.rs') found = [`${name}:build`, 'build'];
  else {
    const from = parts.lastIndexOf('src');
    found = [name, ...parts.slice(crate ? Number(parts[0] === 'src') : from + 1)];
    if (/^(lib|main)$/.test(found[found.length - 1] ?? '') && found.length === 2) found.pop();
  }
  if (found.length > 1 && found[found.length - 1] === 'mod') found.pop();
  project.notes.set(notes, found);
  return found;
}

/** What `crate`, `self`, `super` and the names of other crates stand for. */
export function absolute(
  path: string[],
  { module, scope }: Place,
  project: CommonProject,
): string[] | undefined {
  const home = moduleOf(module.path, project);
  const here = [...home, ...scope.path.slice(0, scope.wall)];
  const [first = '', ...rest] = path;
  if (first === 'crate') return [...home.slice(0, home[0]?.includes(':') ? 2 : 1), ...rest];
  if (first === 'self') {
    const at = [...here, ...rest];
    // Beside a test's own file, not in a folder of its name.
    const beside = home[0]?.includes(':') ? [...here.slice(0, -1), ...rest] : at;
    return project.isSpace(at) || !project.isSpace(beside) ? at : beside;
  }
  if (first === 'super') {
    let up = 1;
    while (rest[up - 1] === 'super') up++;
    return [...here.slice(0, -up), ...rest.slice(up - 1)];
  }
  if (path.length === 1 || project.isSpace([...here, first])) return undefined;
  if (home[0]?.includes(':') && project.isSpace([...here.slice(0, -1), first]))
    return [...here.slice(0, -1), ...path];
  return cratesIn(project).some(({ name }) => name === first) ? path : undefined;
}
