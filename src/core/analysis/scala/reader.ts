import { startCommon } from '../common';
import type { LanguageReader } from '../readers';
import { spec } from './spec';

const blank = (text: string) => text.replace(/[^\r\n]/g, ' ');
/** The grammar takes the brackets of a class for the ones of `@Inject()` in front of them. */
const NOTED = /(\bclass\s+\w+(?:\[[^\]\n]*\])?\s*)((?:@[\w.]+(?:\(\))?\s*)+)(?=\(|private\b|protected\b)/g;

const ready = (text: string) =>
  text
    .replace(NOTED, (_, before: string, notes: string) => before + blank(notes))
    // A comma behind the last thing in a list, as long as only room comes after it.
    .replace(/,(?=[^\S\n]*\n\s*[)\]])/g, ' ');

export const reader: LanguageReader = { tree: { texts: true, ready }, start: startCommon(spec) };
