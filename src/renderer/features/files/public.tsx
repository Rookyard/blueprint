/** What other areas may use from files. The arguments are the promise. */
import type { Icon } from '@phosphor-icons/react';
import type { ProjectPath } from '../../../shared';
import { fileKind, iconForKind } from './icons';
import { revealInTree } from './tree';

export { fileTint } from './icons';

/**
 * The icon for a file, by its name, already in its quiet color:
 * `const Icon = fileIcon(path)`, then `<Icon size={15} aria-hidden="true" />`.
 * It keeps that color on any surface. Pass `color="currentColor"` to blend in instead.
 */
export function fileIcon(path: ProjectPath): Icon {
  return iconForKind(fileKind(path));
}
/** Shows a file in the organizer, opening the folders above it. */
export function showInFiles(path: ProjectPath): void {
  void revealInTree(path);
}
