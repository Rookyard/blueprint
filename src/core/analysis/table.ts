/** Every language that is read, one line each. The README next to this says how to add one. */
import { c } from './c';
import { cpp } from './cpp';
import { csharp } from './csharp';
import { dart } from './dart';
import { elixir } from './elixir';
import { gdscript } from './gdscript';
import { go } from './go';
import { java } from './java';
import { kotlin } from './kotlin';
import type { Language } from './language';
import { lua } from './lua';
import { objc } from './objc';
import { php } from './php';
import { python } from './python';
import { ruby } from './ruby';
import { rust } from './rust';
import { scala } from './scala';
import { shell } from './shell';
import { swift } from './swift';
import { javascript, typescript } from './typescript';
import { zig } from './zig';

export const LANGUAGES: Language[] = [
  // In alphabetical order, one per line.
  c,
  cpp,
  csharp,
  dart,
  elixir,
  gdscript,
  go,
  java,
  javascript,
  kotlin,
  lua,
  objc,
  php,
  python,
  ruby,
  rust,
  scala,
  shell,
  swift,
  typescript,
  zig,
];
