/**
 * Grammars whose package comes without WebAssembly, by the folder of the language in
 * `src/core/analysis`. `grammar.mjs` makes them, `notices.mjs` names whose work they are.
 */
export const RECIPES = {
  swift: {
    package: 'tree-sitter-swift@0.7.1',
    integrity:
      'sha512-pneKVTuGamaBsqqqfB9BvNQjktzh/0IVPR54jLB5Fq/JTDQwYHd0Wo6pVyZ5jAYpbztzq+rJ/rpL9ruxTmSoKw==',
    license: 'MIT',
    source: 'https://github.com/alex-pinkus/tree-sitter-swift',
    /** What's changed in its source before it's made: file, from, to. */
    changes: [
      // A long is 32 bits here, and this is the 33rd.
      ['scanner.c', '1UL << FAKE_TRY_BANG', '1ULL << FAKE_TRY_BANG'],
      // It asks for room for nothing and then writes in it.
      ['scanner.c', 'calloc(0, sizeof', 'calloc(1, sizeof'],
      // Each reading starts fresh. Otherwise text left open in one file changes how the next one reads.
      [
        'scanner.c',
        'if (length < 4) {',
        'if (length < 4) {\n((struct ScannerState *)payload)->ongoing_raw_str_hash_count = 0;',
      ],
    ],
  },
};
