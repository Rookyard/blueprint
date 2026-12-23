/** Every language that is read, one line each. The README next to this says how to add one. */
import { c } from './c';
import { go } from './go';
import { java } from './java';
import type { Language } from './language';
import { lua } from './lua';
import { php } from './php';
import { python } from './python';
import { ruby } from './ruby';
import { rust } from './rust';
import { shell } from './shell';
import { swift } from './swift';
import { javascript, typescript } from './typescript';

export const LANGUAGES: Language[] = [
  // In alphabetical order, one per line.
  c,
  go,
  java,
  javascript,
  lua,
  php,
  python,
  ruby,
  rust,
  shell,
  swift,
  typescript,
];
