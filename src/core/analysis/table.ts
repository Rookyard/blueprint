/** Every language that is read, one line each. The README next to this says how to add one. */
import { c } from './c';
import { dart } from './dart';
import { go } from './go';
import { java } from './java';
import type { Language } from './language';
import { python } from './python';
import { rust } from './rust';
import { swift } from './swift';
import { javascript, typescript } from './typescript';

export const LANGUAGES: Language[] = [
  // In alphabetical order, one per line.
  c,
  dart,
  go,
  java,
  javascript,
  python,
  rust,
  swift,
  typescript,
];
