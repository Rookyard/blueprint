/** What there is to say about a language. Each has a folder of its own and a line in `table.ts`. */
import type { LanguageId } from '../../shared';
import type { ScannedBox } from './python/scan';
import type { TreeOptions } from './tree';
import type { Start } from './trees';

export interface Language {
  id: LanguageId;
  /** As people say it: "C#". */
  title: string;
  /** Without the dot. */
  endings: string[];
  /** Whole names of files, like `Rakefile`. */
  names?: string[];
  /**
   * Files that look like another language by their name and are really this one, by what's in them:
   * a `.h` with a class in it is C++.
   */
  takes?: { endings: string[]; when: RegExp };
  /** The grammar as WebAssembly, in a chunk of its own, so only what a project needs is loaded. */
  grammar?: () => Promise<{ grammar: string }>;
  tree?: TreeOptions;
  /** Reads files. Without it, something else in this folder does, like the compiler for TypeScript. */
  start?: Start;
  /** Finds boxes for the timeline without a parser. Without it, the parser does that too. */
  scan?: (text: string, path: string) => ScannedBox[];
  /** Files that say how the others are read, by their name or the end of their path: `Cargo.toml`. */
  settings?: RegExp;
  /** What its tools leave behind, which is nobody's code. */
  made?: { folders?: string[]; path?: RegExp };
  /** Tests that aren't in a folder for tests, by the end of their path. */
  tests?: RegExp;
  /** Files that only set the project up. */
  setup?: RegExp;
  /** Between a type and its method when someone says it: `Cart::add`. A dot when it's left out. */
  joiner?: string;
  comments: { line?: string; block?: [string, string] };
}
