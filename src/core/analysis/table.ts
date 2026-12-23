/** Every language that is read, one line each. The README next to this says how to add one. */
import { c } from './c';
import { csharp } from './csharp';
import { go } from './go';
import { java } from './java';
import { kotlin } from './kotlin';
import type { Language } from './language';
import { python } from './python';
import { rust } from './rust';
import { scala } from './scala';
import { swift } from './swift';
import { javascript, typescript } from './typescript';

export const LANGUAGES: Language[] = [
  // In alphabetical order, one per line.
  c,
  csharp,
  go,
  java,
  javascript,
  kotlin,
  python,
  rust,
  scala,
  swift,
  typescript,
];
