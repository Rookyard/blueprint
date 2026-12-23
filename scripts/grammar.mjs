/**
 * Makes the grammar of a language whose package comes without WebAssembly, from the source in that
 * package: `src/core/analysis/<folder>/grammar.wasm`, with its license beside it. What to make it from
 * is in `grammar-recipes.mjs`. Needs clang and wasm-ld, takes up to a few minutes, and is only needed
 * for a new language or a newer version.
 *
 *   node scripts/grammar.mjs swift
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RECIPES } from './grammar-recipes.mjs';

const folder = process.argv[2] ?? '';
const recipe = RECIPES[folder];
if (!recipe) {
  console.error(`Say which one: ${Object.keys(RECIPES).join(', ')}`);
  process.exit(1);
}
const target = path.resolve(import.meta.dirname, '../src/core/analysis', folder);
const work = mkdtempSync(path.join(tmpdir(), 'grammar-'));
const inWork = (...parts) => path.join(work, ...parts);
const run = (program, args, cwd = work) => execFileSync(program, args, { cwd, encoding: 'utf8' });

try {
  // Nothing of the package is run or installed: it's only unpacked.
  const file = run('npm', ['pack', recipe.package, '--silent']).trim();
  const sum = `sha512-${createHash('sha512')
    .update(readFileSync(inWork(file)))
    .digest('base64')}`;
  if (sum !== recipe.integrity) throw new Error(`${recipe.package} isn't what it was: ${sum}`);
  run('tar', ['xzf', file]);
  const source = inWork('package', 'src');

  const change = (name, from, to) => {
    const text = readFileSync(path.join(source, name), 'utf8');
    if (!text.includes(from)) throw new Error(`${name} has changed: ${from}`);
    writeFileSync(path.join(source, name), text.replace(from, to));
  };
  // Without this, reading takes a third longer. It's only there to spare the compiler.
  const parser = path.join(source, 'parser.c');
  writeFileSync(parser, readFileSync(parser, 'utf8').replace('#pragma clang optimize off', ''));
  for (const [name, from, to] of recipe.changes ?? []) change(name, from, to);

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
  const [, exported] = /\b(tree_sitter_\w+)\(void\)\s*\{/.exec(readFileSync(parser, 'utf8')) ?? [];
  run('clang', [
    '--target=wasm32-unknown-unknown',
    ...['-o', 'grammar.wasm', '-shared', '-fPIC', '-Os', '-DNDEBUG', '-nostdlib', '-mno-bulk-memory'],
    ...['-fvisibility=hidden', '-isystem', 'include', '-I', source],
    ...['experimental-pic', `export=${exported}`, 'allow-undefined', 'no-entry', 'strip-all'].map(
      (option) => `-Wl,--${option}`,
    ),
    ...['parser.c', 'scanner.c'].map((name) => path.join(source, name)).filter((file) => existsSync(file)),
  ]);
  mkdirSync(target, { recursive: true });
  copyFileSync(inWork('grammar.wasm'), path.join(target, 'grammar.wasm'));
  copyFileSync(inWork('package', 'LICENSE'), path.join(target, 'grammar.LICENSE.txt'));
  console.log(`Made from ${recipe.package}: ${readFileSync(inWork('grammar.wasm')).length} bytes`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
