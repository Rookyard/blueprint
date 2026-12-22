/**
 * What's typed in the editor but isn't in any file yet. Going back puts it on the timeline first,
 * because work nobody saved is still work.
 */
import type { GoBackScope, ProjectPath } from '../../../shared';
import { pathOfSymbol } from '../../../shared';
import * as editor from '../editor/public';

interface Unsaved {
  unsavedFiles(): ProjectPath[];
  saveFile(path: ProjectPath): Promise<boolean>;
}
const { unsavedFiles, saveFile } = editor as unknown as Partial<Unsaved>;

export function unsavedIn(scope: GoBackScope): ProjectPath[] {
  const unsaved = unsavedFiles?.() ?? [];
  if (scope.kind === 'project') return unsaved;
  const paths = scope.kind === 'files' ? scope.paths : [pathOfSymbol(scope.symbolId)];
  return unsaved.filter((path) => paths.includes(path));
}
/** False when one couldn't be saved. The editor has told the person why. */
export async function saveFirst(paths: ProjectPath[]): Promise<boolean> {
  for (const path of paths) if (saveFile && !(await saveFile(path))) return false;
  return true;
}
