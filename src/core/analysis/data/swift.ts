/// <reference path="./assets.d.ts" />
/** The package for Swift comes without WebAssembly, so ours is made from it: `scripts/swift-grammar.mjs`. */
import grammar from './tree-sitter-swift.wasm?url&inline';

export { grammar };
