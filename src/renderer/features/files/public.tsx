/** What other areas may use from files. v0: the arguments are the promise. */
import type { Icon } from '@phosphor-icons/react';
import { File } from '@phosphor-icons/react';
import type { ProjectPath } from '../../../shared';

/** The icon for a file, by its name. */
export function fileIcon(_path: ProjectPath): Icon {
  return File;
}
/** Shows a file in the organizer, opening the folders above it. */
export function showInFiles(_path: ProjectPath): void {}
