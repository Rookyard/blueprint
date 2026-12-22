/** What other areas may use from the editor. The props are the promise. */
import type { ProjectPath } from '../../../shared';
import { bufferAt, saveFile as save, unsaved } from './buffers';

export { CodeBox, type CodeBoxProps } from './code/CodeBox';
export { DiffView, type DiffViewProps } from './code/DiffView';

/** Files with changes that aren't on disk yet. */
export const unsavedFiles = (): ProjectPath[] => unsaved().map((buffer) => buffer.path);
/** Saves an open file. True when it's on disk. Otherwise the person has been told why not. */
export const saveFile = (path: ProjectPath): Promise<boolean> => save(path);
/** Goes back to the saved version, for when the person chose "Don't save". */
export const discardChanges = (path: ProjectPath): void => bufferAt(path)?.discard();
