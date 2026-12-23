/**
 * Grammars whose package comes without WebAssembly, by the folder of the language in
 * `src/core/analysis`. `grammar.mjs` makes them, `notices.mjs` names whose work they are.
 */
export const RECIPES = {
  // Its package brings a file, but one that was made for a much older program to run it.
  dart: {
    package: 'tree-sitter-dart@1.0.0',
    integrity:
      'sha512-Ve5YMPJjjGW9LEsO+MngAOibQsw5obFp+bUT41pvwdcXWRwJImOWs3eaPi6AubEiBmc09qvhdvxeIXvxlhMnug==',
    license: 'ISC',
    source: 'https://github.com/UserNobody14/tree-sitter-dart',
  },
  gdscript: {
    package: 'tree-sitter-gdscript@6.1.0',
    integrity:
      'sha512-Uy5+GWLkec2JaS1mamiJYsC9j/JoW2FxFq4bnji95gyTtMTsqO6+RSVIaBTU/vRGSNEi3PVDZzyV0j3B4RdntA==',
    license: 'MIT',
    source: 'https://github.com/PrestonKnopp/tree-sitter-gdscript',
  },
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
