/** Every language that is read, one line each. The README next to this says how to add one. */
import { c } from './c';
import { css } from './css';
import { go } from './go';
import { html } from './html';
import { java } from './java';
import type { Language } from './language';
import { less } from './less';
import { python } from './python';
import { rust } from './rust';
import { scss } from './scss';
import { swift } from './swift';
import { javascript, typescript } from './typescript';

export const LANGUAGES: Language[] = [
  // In alphabetical order, one per line.
  c,
  css,
  go,
  html,
  java,
  javascript,
  less,
  python,
  rust,
  scss,
  swift,
  typescript,
];
