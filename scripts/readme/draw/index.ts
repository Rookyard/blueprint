import type { Theme } from '../../../src/renderer/styles/themes';
import { change } from './change';
import { hero } from './hero';
import { how } from './how';
import { levels } from './levels';
import { parts } from './parts';
import { timeline } from './timeline';

export { themes } from '../../../src/renderer/styles/themes';
/** The name of each file, without -day or -night. */
export const pictures: Record<string, (theme: Theme) => string> = {
  hero,
  'how-it-works': how,
  'blueprint-levels': levels,
  timeline,
  change,
  parts,
};
