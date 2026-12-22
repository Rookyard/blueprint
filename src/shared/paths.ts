import { AppError, type ProjectPath } from './contracts/common';

/** Turns any relative path into the project form, and refuses one that leaves the project. */
export function toProjectPath(input: string): ProjectPath {
  const parts: string[] = [];
  const raw = input.replace(/\\/g, '/');
  if (/^([a-zA-Z]:)?\//.test(raw) || raw.startsWith('//')) {
    throw new AppError('outside-project', `"${input}" isn't inside the project.`);
  }
  for (const part of raw.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) {
        throw new AppError('outside-project', `"${input}" isn't inside the project.`);
      }
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join('/');
}
export const folderOf = (path: ProjectPath): ProjectPath =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
export const baseName = (path: ProjectPath): string => path.slice(path.lastIndexOf('/') + 1);
export const joinPath = (...parts: string[]): ProjectPath => toProjectPath(parts.filter(Boolean).join('/'));
export function extensionOf(path: ProjectPath): string {
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
}
export const isInside = (path: ProjectPath, folder: ProjectPath): boolean =>
  folder === '' || path === folder || path.startsWith(`${folder}/`);
/** Where a file is after these moves, old place to new. A folder takes everything in it along. */
export function placeAfter(path: ProjectPath, moved: ReadonlyMap<ProjectPath, ProjectPath>): ProjectPath {
  for (let at = path; at !== ''; at = folderOf(at)) {
    const to = moved.get(at);
    if (to !== undefined) return to + path.slice(at.length);
  }
  return path;
}
