/** What other features may use from the editor. The props are the promise. */
import type { ProjectPath } from '../../../shared';
import { saveFile as save, unsaved } from './buffers';

export { CodeBox, type CodeBoxProps } from './code/CodeBox';
export { DiffView, type DiffViewProps } from './code/DiffView';
/** For drawing lines of code in another arrangement: which words changed, and the pieces of a line in color. */
export { planDiff } from './code/diff';
export { Pieces as CodePieces } from './code/Row';
export { markInside, type TokenLine, useTokens } from './code/tokens';
export { addToEditor, drawIn, type EditorPart, openEditors } from './plug';

/** Files with changes that aren't on disk yet. */
export const unsavedFiles = (): ProjectPath[] => unsaved().map((buffer) => buffer.path);
/** Saves an open file. True when it's on disk. Otherwise the person has been told why not. */
export const saveFile = (path: ProjectPath): Promise<boolean> => save(path);
