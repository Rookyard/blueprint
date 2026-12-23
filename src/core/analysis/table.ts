/** Every language that is read, one line each. The README next to this says how to add one. */
import { c } from './c';
import { cpp } from './cpp';
import { csharp } from './csharp';
import { css } from './css';
import { dart } from './dart';
import { elixir } from './elixir';
import { gdscript } from './gdscript';
import { go } from './go';
import { html } from './html';
import { java } from './java';
import { kotlin } from './kotlin';
import type { Language } from './language';
import { less } from './less';
import { lua } from './lua';
import { objc } from './objc';
import { php } from './php';
import { powershell } from './powershell';
import { python } from './python';
import { ruby } from './ruby';
import { rust } from './rust';
import { scala } from './scala';
import { scss } from './scss';
import { shell } from './shell';
import { swift } from './swift';
import { javascript, typescript } from './typescript';
import { zig } from './zig';

export const LANGUAGES: Language[] = [
  // In alphabetical order, one per line.
  c,
  cpp,
  csharp,
  css,
  dart,
  elixir,
  gdscript,
  go,
  html,
  java,
  javascript,
  kotlin,
  less,
  lua,
  objc,
  php,
  powershell,
  python,
  ruby,
  rust,
  scala,
  scss,
  shell,
  swift,
  typescript,
  zig,
];
