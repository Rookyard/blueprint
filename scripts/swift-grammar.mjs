/**
 * Makes `src/core/analysis/data/tree-sitter-swift.wasm`, the grammar the blueprint reads Swift with.
 * The official package has only programs for each system and the source, so ours is made from that
 * source. Needs clang and wasm-ld, takes a few minutes, and is only needed for a newer version.
 *
 *   node scripts/swift-grammar.mjs
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PACKAGE = 'tree-sitter-swift@0.7.1';
const INTEGRITY =
  'sha512-pneKVTuGamaBsqqqfB9BvNQjktzh/0IVPR54jLB5Fq/JTDQwYHd0Wo6pVyZ5jAYpbztzq+rJ/rpL9ruxTmSoKw==';

const data = path.resolve(import.meta.dirname, '../src/core/analysis/data');
const work = mkdtempSync(path.join(tmpdir(), 'swift-grammar-'));
const inWork = (...parts) => path.join(work, ...parts);
const run = (program, args, cwd = work) => execFileSync(program, args, { cwd, encoding: 'utf8' });

try {
  // Nothing of the package is run or installed: it's only unpacked.
  const file = run('npm', ['pack', PACKAGE, '--silent']).trim();
  const sum = `sha512-${createHash('sha512')
    .update(readFileSync(inWork(file)))
    .digest('base64')}`;
  if (sum !== INTEGRITY) throw new Error(`${PACKAGE} isn't what it was: ${sum}`);
  run('tar', ['xzf', file]);
  const source = inWork('package', 'src');

  const change = (name, from, to) => {
    const text = readFileSync(path.join(source, name), 'utf8');
    if (!text.includes(from)) throw new Error(`${name} has changed: ${from}`);
    writeFileSync(path.join(source, name), text.replace(from, to));
  };
  // Without this, reading takes a third longer. It's only there to spare the compiler.
  change('parser.c', '#pragma clang optimize off', '');
  // A long is 32 bits here, and this is the 33rd.
  change('scanner.c', '1UL << FAKE_TRY_BANG', '1ULL << FAKE_TRY_BANG');
  // It asks for room for nothing and then writes in it.
  change('scanner.c', 'calloc(0, sizeof', 'calloc(1, sizeof');
  // Each reading starts fresh. Otherwise text left open in one file changes how the next one reads.
  change(
    'scanner.c',
    'if (length < 4) {',
    'if (length < 4) {\n((struct ScannerState *)payload)->ongoing_raw_str_hash_count = 0;',
  );

  // The parser brings its own memory functions along at run time, so only their names are needed.
  mkdirSync(inWork('include'));
  const headers = {
    'string.h': `#include <stddef.h>
void *memcpy(void *, const void *, size_t); void *memmove(void *, const void *, size_t);
void *memset(void *, int, size_t); int memcmp(const void *, const void *, size_t);
size_t strlen(const char *); int strcmp(const char *, const char *);`,
    'stdlib.h': `#include <stddef.h>
void *malloc(size_t); void *calloc(size_t, size_t); void *realloc(void *, size_t); void free(void *);
_Noreturn void abort(void);`,
    'stdio.h': '#include <stddef.h>',
    'wctype.h': `typedef unsigned wint_t;
int iswspace(wint_t); int iswalpha(wint_t); int iswalnum(wint_t); int iswdigit(wint_t);
int iswupper(wint_t); int iswlower(wint_t); wint_t towlower(wint_t); wint_t towupper(wint_t);`,
    'assert.h': '#define assert(x) ((void)0)\n#define static_assert _Static_assert',
  };
  for (const [name, text] of Object.entries(headers)) {
    writeFileSync(inWork('include', name), `#pragma once\n${text}\n`);
  }
  run('clang', [
    '--target=wasm32-unknown-unknown',
    ...['-o', 'swift.wasm', '-shared', '-fPIC', '-Os', '-DNDEBUG', '-nostdlib', '-mno-bulk-memory'],
    ...['-fvisibility=hidden', '-isystem', 'include', '-I', source],
    ...['experimental-pic', 'export=tree_sitter_swift', 'allow-undefined', 'no-entry', 'strip-all'].map(
      (option) => `-Wl,--${option}`,
    ),
    path.join(source, 'parser.c'),
    path.join(source, 'scanner.c'),
  ]);
  copyFileSync(inWork('swift.wasm'), path.join(data, 'tree-sitter-swift.wasm'));
  copyFileSync(inWork('package', 'LICENSE'), path.join(data, 'tree-sitter-swift.LICENSE.txt'));
  console.log(`Made from ${PACKAGE}: ${readFileSync(inWork('swift.wasm')).length} bytes`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
