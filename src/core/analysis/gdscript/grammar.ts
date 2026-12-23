/// <reference path="../data/assets.d.ts" />
/** The package for GDScript comes without WebAssembly, so ours is made from it: `scripts/grammar.mjs`. */
import grammar from './grammar.wasm?url&inline';

export { grammar };
