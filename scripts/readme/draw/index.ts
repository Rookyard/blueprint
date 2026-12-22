import type { Theme } from '../../../src/renderer/styles/themes';
import { hero } from './hero';

export { themes } from '../../../src/renderer/styles/themes';
/** The name of each file, without -day or -night. */
export const pictures: Record<string, (theme: Theme) => string> = {
  hero,
};
