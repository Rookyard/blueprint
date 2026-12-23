/** Which file an import means, from `pubspec.yaml` and where the files are. */
import { folderOf, type ProjectPath } from '../../../shared';
import type { CommonProject, Import } from '../common';

function packagesIn(project: CommonProject): Map<string, string> {
  const known = project.notes.get('dart') as Map<string, string> | undefined;
  if (known) return known;
  const packages = new Map<string, string>();
  for (const [path, text] of project.configs) {
    if (!/(^|\/)pubspec\.yaml$/.test(path)) continue;
    const name = /^name:\s*["']?([\w-]+)/m.exec(text)?.[1];
    if (name) packages.set(name, folderOf(path));
  }
  project.notes.set('dart', packages);
  return packages;
}

const joined = (folder: string, path: string): string => {
  const parts = folder ? folder.split('/') : [];
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
};

export function locate(item: Import, from: ProjectPath, project: CommonProject): ProjectPath[] {
  const { file = '' } = item;
  const [, name = '', rest = ''] = /^package:([^/]+)\/(.+)$/.exec(file) ?? [];
  if (/^\w+:/.test(file) && !name) return [];
  let path: string;
  if (name) {
    const folder = packagesIn(project).get(name);
    if (folder === undefined) return [];
    path = joined(folder, `lib/${rest}`);
  } else path = joined(folderOf(from), file);
  return project.modules.has(path) ? [path] : [];
}

/** Every file has its own names. A `part of` another one shares them with it. */
export function libraryOf(path: ProjectPath, project: CommonProject): string[] {
  const notes = `dart:${path}`;
  const known = project.notes.get(notes) as string[] | undefined;
  if (known) return known;
  const at = wholeOf(path, project) ?? path;
  const home = [at.replace(/\.dart$/, '').replaceAll('.', '_')];
  project.notes.set(notes, home);
  return home;
}
/** The file that this one is a part of. */
export function wholeOf(path: ProjectPath, project: CommonProject): ProjectPath | undefined {
  const of = project.modules.get(path)?.imports.find((item) => item.as === 'part of');
  // `part of shop.cart;` names no file, but the file it belongs to names this one.
  return of && (locate(of, path, project)[0] ?? partOf(path, project));
}
function partOf(path: ProjectPath, project: CommonProject): ProjectPath | undefined {
  for (const module of project.modules.values())
    for (const item of module.imports)
      if (item.as === 'part' && locate(item, module.path, project)[0] === path) return module.path;
  return undefined;
}
