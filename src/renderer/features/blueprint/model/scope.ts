/** Where in the blueprint someone is: the whole project, an area, a folder, a file or one box. */
import type { IsoTime, ProjectPath, SymbolId } from '../../../../shared';
import { nameOfSymbol, pathOfSymbol } from '../../../../shared';
import type { Atlas } from './atlas';

export type Since =
  | { kind: 'today' }
  | { kind: 'moment'; momentId: string; at: IsoTime; title: string }
  | { kind: 'agent'; agentId: string; name: string }
  | { kind: 'you' };

export type Scope =
  | { at: 'project' }
  | { at: 'area'; area: string }
  /** Part of a big area. */
  | { at: 'folder'; area: string; folder: ProjectPath }
  | { at: 'file'; path: ProjectPath }
  /** One box in the middle, with what uses it and what it uses. */
  | { at: 'box'; id: SymbolId }
  | { at: 'changed'; since: Since };

export const PROJECT: Scope = { at: 'project' };

/** The same key means the same place, so boxes stay where they were. */
export function scopeKey(scope: Scope): string {
  switch (scope.at) {
    case 'project':
      return 'project';
    case 'area':
      return `area ${scope.area}`;
    case 'folder':
      return `folder ${scope.area} ${scope.folder}`;
    case 'file':
      return `file ${scope.path}`;
    case 'box':
      return `box ${scope.id}`;
    case 'changed': {
      const { since } = scope;
      const what = since.kind === 'moment' ? since.momentId : since.kind === 'agent' ? since.agentId : '';
      return `changed ${since.kind} ${what}`;
    }
  }
}

/** Reads what other areas pass in: a box id, a file path, an area id, or null for everything. */
export function scopeFor(focus: string | null | undefined, atlas: Atlas): Scope {
  if (!focus) return PROJECT;
  if (focus.startsWith('area:')) return settle({ at: 'area', area: focus }, atlas);
  if (focus.includes('#')) return settle({ at: 'box', id: focus }, atlas);
  return settle({ at: 'file', path: focus }, atlas);
}

/** When the thing someone is looking at is gone, the nearest place that still exists. */
export function settle(scope: Scope, atlas: Atlas): Scope {
  if (scope.at === 'box' && !atlas.box(scope.id)) {
    return settle({ at: 'file', path: pathOfSymbol(scope.id) }, atlas);
  }
  if (scope.at === 'file' && !atlas.graph.files[scope.path]) return PROJECT;
  if ((scope.at === 'area' || scope.at === 'folder') && !atlas.area(scope.area)) return PROJECT;
  if (scope.at === 'folder') {
    const inside = atlas.area(scope.area)?.files.some((f) => f.startsWith(`${scope.folder}/`));
    if (!inside) return { at: 'area', area: scope.area };
  }
  return scope;
}

export interface Crumb {
  label: string;
  scope: Scope;
}
export function sayScope(scope: Scope, atlas: Atlas, project: string): string {
  switch (scope.at) {
    case 'project':
      return project;
    case 'area':
      return atlas.area(scope.area)?.name ?? project;
    case 'folder':
      return nameOfSymbol(scope.folder);
    case 'file':
      return nameOfSymbol(scope.path);
    case 'box':
      return atlas.box(scope.id)?.name ?? nameOfSymbol(scope.id);
    case 'changed':
      return saySince(scope.since);
  }
}
export function saySince(since: Since): string {
  if (since.kind === 'today') return 'Changed today';
  if (since.kind === 'agent') return `Changed by ${since.name}`;
  if (since.kind === 'you') return 'Changed by you';
  return `Changed since "${since.title}"`;
}

/** One step out. Null at the top. */
export function outOf(scope: Scope, atlas: Atlas): Scope | null {
  switch (scope.at) {
    case 'project':
      return null;
    case 'area':
    case 'changed':
      return PROJECT;
    case 'folder': {
      const area = atlas.area(scope.area);
      const up = scope.folder.slice(0, scope.folder.lastIndexOf('/'));
      return area && up.length > area.folder.length && up.startsWith(area.folder)
        ? { at: 'folder', area: scope.area, folder: up }
        : { at: 'area', area: scope.area };
    }
    case 'file': {
      // Where the project itself shows its files, there is nothing in between.
      const area = atlas.small?.includes(scope.path) ? undefined : atlas.areaOf(scope.path);
      return area ? { at: 'area', area: area.id } : PROJECT;
    }
    case 'box':
      return { at: 'file', path: pathOfSymbol(scope.id) };
  }
}
export function crumbsOf(scope: Scope, atlas: Atlas, project: string): Crumb[] {
  const crumbs: Crumb[] = [];
  for (let at: Scope | null = scope; at; at = outOf(at, atlas)) {
    crumbs.unshift({ label: sayScope(at, atlas, project), scope: at });
  }
  return crumbs;
}
const DEPTH: Record<Scope['at'], number> = { project: 0, changed: 1, area: 1, folder: 2, file: 3, box: 4 };
export function direction(from: Scope, to: Scope): 'in' | 'out' | 'across' {
  const step = DEPTH[to.at] - DEPTH[from.at];
  return step > 0 ? 'in' : step < 0 ? 'out' : 'across';
}
/** The box in `outer` that someone goes through to reach `inner`. */
export function doorway(outer: Scope, inner: Scope, ids: Set<string>, atlas: Atlas): string | null {
  const path = inner.at === 'box' ? pathOfSymbol(inner.id) : inner.at === 'file' ? inner.path : undefined;
  const tries: Array<string | undefined> = [
    inner.at === 'box' ? inner.id : undefined,
    path,
    inner.at === 'folder' ? `folder:${inner.folder}` : undefined,
    inner.at === 'area' || inner.at === 'folder' ? inner.area : undefined,
    path ? atlas.areaOf(path)?.id : undefined,
  ];
  const found = tries.find((id) => id !== undefined && ids.has(id));
  if (found) return found;
  if (outer.at === 'area' || outer.at === 'folder') {
    const folder = [...ids].find((id) => id.startsWith('folder:') && path?.startsWith(`${id.slice(7)}/`));
    if (folder) return folder;
  }
  return null;
}
