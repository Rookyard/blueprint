/** Scripts by their path in the project, by the name of a singleton, and by the scene they belong to. */
import { baseName, folderOf, type ProjectPath } from '../../../shared';
import type { CommonProject, Place } from '../common';

export const nameOf = (path: ProjectPath) =>
  baseName(path)
    .replace(/\.gd$/, '')
    .replace(/[^\p{L}\p{N}_]/gu, '_');

/** Where `project.godot` is: `res://` starts there. */
function rootOf(path: ProjectPath, project: CommonProject): string {
  let best = '';
  for (const config of project.configs.keys()) {
    const folder = folderOf(config);
    if (
      config.endsWith('project.godot') &&
      (folder === '' || path.startsWith(`${folder}/`)) &&
      folder.length >= best.length
    )
      best = folder;
  }
  return best;
}
function full(said: string, from: ProjectPath, project: CommonProject): ProjectPath {
  const inside = /^res:\/\/(.*)$/.exec(said)?.[1];
  const start = inside !== undefined ? rootOf(from, project) : folderOf(from);
  const parts = start ? start.split('/') : [];
  for (const part of (inside ?? said).split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}
/** The script of `player.gd`, or the one that the first thing in `player.tscn` has. */
export function scriptAt(said: string, from: ProjectPath, project: CommonProject): ProjectPath | undefined {
  const path = full(said, from, project);
  if (project.modules.has(path)) return path;
  const notes = `gdscript:scene:${path}`;
  if (project.notes.has(notes)) return project.notes.get(notes) as ProjectPath | undefined;
  const scene = project.configs.get(path);
  let found: ProjectPath | undefined;
  if (scene !== undefined && path.endsWith('.tscn')) {
    const node = /^\[node [^\]\n]*\]([^[]*)/m.exec(scene)?.[1] ?? '';
    const id = /^script\s*=\s*ExtResource\(\s*"?([^")\s]+)"?\s*\)/m.exec(node)?.[1];
    for (const line of id === undefined ? [] : scene.matchAll(/^\[ext_resource [^\]\n]*\]/gm)) {
      if (new RegExp(`\\bid="?${id?.replace(/\W/g, '\\$&')}"?[\\s\\]]`).test(line[0])) {
        const script = /\bpath="([^"]+)"/.exec(line[0])?.[1];
        const at = script && full(script, path, project);
        if (at && project.modules.has(at)) found = at;
      }
    }
  }
  project.notes.set(notes, found);
  return found;
}
/** `Global="*res://global.gd"` in `project.godot`. */
function singleton(name: string, from: ProjectPath, project: CommonProject): ProjectPath | undefined {
  const root = rootOf(from, project);
  const text = project.configs.get(root ? `${root}/project.godot` : 'project.godot');
  const said =
    /^\w+$/.test(name) && text
      ? new RegExp(`^${name}="\\*?(res://[^"]+)"`, 'm').exec(
          /\[autoload\]([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? '',
        )?.[1]
      : undefined;
  return said ? scriptAt(said, from, project) : undefined;
}

/** Without `class_name` nobody can use the name of a script, so it's kept apart from the others. */
export function spaceOf(path: ProjectPath, project: CommonProject): string[] {
  const own = project.modules.get(path)?.decls.find((decl) => !decl.on);
  const isNamed =
    own !== undefined && project.modules.get(path)?.imports.some((item) => item.as === 'class_name');
  return isNamed ? [] : [`${path.replaceAll('.', '_')}`];
}
export const wholeOf = (path: ProjectPath, project: CommonProject): string[] => [
  ...spaceOf(path, project),
  project.modules.get(path)?.decls.find((decl) => !decl.on)?.name ?? nameOf(path),
];

export function absolute(path: string[], { module }: Place, project: CommonProject): string[] | undefined {
  const [first = '', ...rest] = path;
  const said = first.startsWith('@')
    ? first.slice(1)
    : module.imports.find((item) => item.as === first && item.path)?.path?.[0]?.slice(1);
  if (said !== undefined) {
    const file = scriptAt(said, module.path, project);
    return file ? [...wholeOf(file, project), ...rest] : [];
  }
  const file =
    /^\p{Lu}/u.test(first) && !project.isThere([first]) ? singleton(first, module.path, project) : undefined;
  return file === undefined ? undefined : [...wholeOf(file, project), ...rest];
}
