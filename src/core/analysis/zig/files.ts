/** Which file `@import` means, and what a name comes to that was brought in. */
import { baseName, folderOf, type ProjectPath } from '../../../shared';
import type { CommonProject, Place } from '../common';
import type { CommonModule } from '../common/read';

export const homeOf = (path: ProjectPath): string[] => [path.replace(/\.zig$/, '').replaceAll('.', '_')];

/** What `build.zig` calls the parts of the project: `addModule("tea", .{ .root_source_file = b.path("src/tea.zig") })`. */
function named(name: string, from: ProjectPath, project: CommonProject): ProjectPath | undefined {
  const notes = `zig:${name}`;
  if (project.notes.has(notes)) return project.notes.get(notes) as ProjectPath | undefined;
  let found: ProjectPath | undefined;
  const has = (path: string) => (project.modules.has(path) ? path : undefined);
  const said = /^[\w-]+$/.test(name) ? name : '\\0';
  for (const [path, text] of project.configs) {
    const folder = folderOf(path) ? `${folderOf(path)}/` : '';
    if (/build\.zig$/.test(path)) {
      const file = new RegExp(
        `"${said}"[^;]{0,200}?root_source_file\\s*=\\s*(?:b\\.path\\(|\\.\\{\\s*\\.(?:path|cwd_relative)\\s*=\\s*)"([^"]+)"`,
        's',
      ).exec(text)?.[1];
      // `imports = .{ .name = "tea", .module = tea_module }`, or `addImport("tea", tea_module)`.
      const by = new RegExp(`"${said}"\\s*,\\s*(?:\\.module\\s*=\\s*)?(\\w+)`).exec(text)?.[1];
      const other =
        by &&
        new RegExp(`\\b${by}\\s*=[^;]*?root_source_file\\s*=\\s*b\\.path\\("([^"]+)"`, 's').exec(text)?.[1];
      found ??= has(folder + (file ?? other ?? '?'));
    } else if (new RegExp(`\\.name\\s*=\\s*[."]*${said}\\b`).test(text))
      found ??=
        has(`${folder}src/root.zig`) ?? has(`${folder}src/${name}.zig`) ?? has(`${folder}src/lib.zig`);
  }
  // `@import("root")` is the file a program starts with.
  if (name === 'root') found = has(`${folderOf(from)}/main.zig`);
  project.notes.set(notes, found);
  return found;
}
export function fileOf(said: string, from: ProjectPath, project: CommonProject): ProjectPath | undefined {
  if (!said.endsWith('.zig'))
    return /^(std|builtin|build_options)$/.test(said) ? undefined : named(said, from, project);
  const parts = folderOf(from) ? folderOf(from).split('/') : [];
  for (const part of said.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  const path = parts.join('/');
  return project.modules.has(path) ? path : undefined;
}
/** The name of the type that a whole file is. */
export const wholeName = (module: CommonModule): string | undefined =>
  module.decls.find((decl) => decl.name === '@file')?.gives?.path[0];
export const plainFile = (path: ProjectPath) => baseName(path).replace(/\.zig$/, '');

export function absolute(path: string[], { module }: Place, project: CommonProject): string[] | undefined {
  let at = module;
  let names = path;
  for (let step = 0; step < 12; step++) {
    const [first = '', ...rest] = names;
    if (first.startsWith('@')) {
      const file = fileOf(first.slice(1), at.path, project);
      const other = file === undefined ? undefined : project.modules.get(file);
      // From the library or from outside.
      if (!other) return [];
      const whole = wholeName(other);
      const next = rest[0] !== undefined && other.imports.some((item) => item.as === rest[0]);
      if (!next) return [...homeOf(other.path), ...(whole ? [whole] : []), ...rest];
      at = other;
      names = rest;
      continue;
    }
    const item = at.imports.find((one) => one.as === first);
    if (!item?.path)
      return at === module && step === 0
        ? undefined
        : [...homeOf(at.path), ...(wholeName(at) ? [wholeName(at) ?? ''] : []), ...names];
    names = [...item.path, ...rest];
  }
  return [];
}
