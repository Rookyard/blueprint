/**
 * Projects that somebody made to stop the reader, or that are only odd. Nothing in them may take for
 * ever, and what's wrong with one file never takes the others along.
 *
 *   HOSTILE=1 npx vitest run src/core/analysis/hostile.test.ts --silent=false   far bigger ones, slowly
 */
import { describe, expect, it } from 'vitest';
import type { LanguageId } from '../../shared';
import { isMadeByTools, languageCalled } from './languages';
import type { Sample } from './sample';
import { LANGUAGES } from './table';
import { readProject } from './testing';

const read = async (files: Record<string, string>) => readProject(files).service.get();
const samples = Object.values(
  import.meta.glob<{ sample?: Sample; samples?: Partial<Record<LanguageId, Sample>> }>('./*/sample.ts', {
    eager: true,
  }),
);
const endingOf = (id: LanguageId) => languageCalled(id)?.endings[0] ?? id;

describe('text that a pattern could take for ever on', () => {
  it.each<[string, string, string]>([
    ['a path put together in Shell', 'a.sh', `source "$DIR/${'a'.repeat(60)}*"\ngo() { echo hi; }\n`],
    [
      'notes with much room between them in Kotlin',
      'a.kt',
      `${'@Some   '.repeat(40)}\nfun go() = 1\n${'@Some \t \n'.repeat(40)}fun on() = 2\n`,
    ],
    ['blank lines in PHP', 'a.php', `<?php\nfunction go() {}\n${'\n'.repeat(60_000)}`],
    ['blank lines behind a comma in Scala', 'a.scala', `def go() = f(1,${'\n'.repeat(20_000)}2)\n`],
    [
      'a template of Elixir',
      'a.ex',
      `defmodule A do\n  def go do\n    ~H"""\n${'<% \n'.repeat(9000)}\n    """\n  end\nend\n`,
    ],
  ])('%s', async (_, path, text) => {
    const graph = await read({ [path]: text });
    expect(Object.values(graph.symbols).some((box) => /\b(go|on)\b/.test(box.id))).toBe(true);
  });
  it('an address in a stylesheet', async () => {
    const graph = await read({
      'a.css': `@import url(${' '.repeat(14_000)};\n@import url( "b.css" );\n@import url(c.css);\n.go { color: red; }\n`,
      'b.css': '.b { color: red; }\n',
      'c.css': '.c { color: red; }\n',
    });
    expect(graph.files['a.css']?.imports).toEqual(['b.css', 'c.css']);
  });
  it('a piece of Sass or Less that somebody is still writing', async () => {
    const graph = await read({
      'a.scss': '.go { color: red; }\n.on { width: #{$wide',
      'b.less': '.go { color: red; }\n.@{on',
      'c.css': '.go { color: red; }\n#{\n#{\n',
    });
    expect(graph.files['a.scss']?.problem).toContain('no "}"');
    for (const path of ['a.scss', 'b.less', 'c.css'])
      expect(Object.values(graph.symbols).some((box) => box.path === path && box.name.includes('go'))).toBe(
        true,
      );
  });
  it('settings', async () => {
    const graph = await read({
      'CMakeLists.txt': `${'set('.repeat(40_000)}${'a'.repeat(14_000)}`,
      'a.csproj': '<Using '.repeat(30_000),
      'project.godot': '',
      'a.tscn': '[node \n[ext_resource \n'.repeat(20_000),
      'a.c': '#include "a.h"\nint go(void) { return 1; }\n',
      'a.cs': 'class A { void Go() {} }\n',
      'a.gd': 'func go():\n\tpass\n',
    });
    expect(Object.keys(graph.symbols)).toEqual(expect.arrayContaining(['a.c#go', 'a.cs#A.Go', 'a.gd#a.go']));
  });
  it('names of files', () => {
    expect(isMadeByTools(`bootstrap${'.0'.repeat(120)}.cs`)).toBe(false);
    expect(isMadeByTools('bootstrap-5.3.1-grid.css')).toBe(true);
    expect(isMadeByTools(`a/target/${'-'.repeat(250)}`)).toBe(false);
    expect(isMadeByTools('a/target/x86_64-unknown-linux-gnu/release/a.rs')).toBe(true);
  });
});

describe('files that hand on what others have', () => {
  it('in a circle', async () => {
    const graph = await read({
      'a.sh': 'source ./b.sh\ngo() { there; nowhere; }\n',
      'b.sh': 'source ./a.sh\nsource ./c.sh\n',
      'c.sh': 'source ./b.sh\nthere() { echo hi; }\n',
      'a.dart': "part of 'b.dart';\nvoid go() { nowhere(); there(); }\n",
      'b.dart': "part of 'a.dart';\nvoid there() {}\n",
    });
    expect(Object.keys(graph.wires)).toContain('a.sh#go>c.sh#there>calls');
  });
  it('along very many ways', async () => {
    const files: Record<string, string> = { 'end.sh': 'there() { echo hi; }\n' };
    for (let i = 0; i < 40; i++) {
      const next = i === 39 ? 'source ./end.sh\n' : `source ./a${i + 1}.sh\nsource ./b${i + 1}.sh\n`;
      files[`a${i}.sh`] = `${next}go${i}() { nowhere; there; }\n`;
      files[`b${i}.sh`] = next;
    }
    const graph = await read(files);
    expect(Object.keys(graph.wires)).toContain('a0.sh#go0>end.sh#there>calls');
  });
});

/** What stays in line with `tooMuch`: a million letters in lines that are long, but not all. */
const PUMPS = [
  ...['\n', ' \n', 'a\n', '(\n', '((((\n', '{\n', '[\n', '<\n', '"\n', "'\n", '`\n', '/*\n', '*/\n', '//\n'],
  ...['#\n', '#if a\n', '@A\n', '@A(\n', '<a \n', '<!--\n', '${\n', '#{\n', '"${\n', '\\\n', ',\n', ';\n'],
  ...[
    'if a {\n',
    'fn a(\n',
    'a.b.\n',
    'a: b\n',
    'a = \n',
    'int \n',
    'class A {\n',
    'do\n',
    '-- \n',
    '=begin\n',
  ],
  ...['a::b\n', '=> \n', 'a b c d\n', 'let a = b;\n', 'a(b, c)\n', '/** @a {b} */\n', '<<<A\n', '$$\n'],
];
const HOSTILE = process.env.HOSTILE ?? '';
describe.each(LANGUAGES.filter(({ id }) => HOSTILE === '1' || HOSTILE === id))('$title', ({ id }) => {
  const sample = samples
    .map((one) => one.samples?.[id] ?? one.sample)
    .find((one) => {
      return one && Object.keys(one.files).some((path) => path.endsWith(`.${endingOf(id)}`));
    });
  const start = Object.entries(sample?.files ?? {}).find(([path]) => path.endsWith(`.${endingOf(id)}`))?.[1];
  it.each(PUMPS)(
    '%j',
    async (pump) => {
      const size = Number(process.env.SIZE ?? 200_000);
      for (const text of [pump.repeat(size / pump.length), (start ?? '') + pump.repeat(size / pump.length)]) {
        const at = performance.now();
        const { service } = readProject({
          [`bad.${endingOf(id)}`]: text,
          [`good.${endingOf(id)}`]: start ?? '',
        });
        const graph = await service.get();
        const took = performance.now() - at;
        if (took > 4000) console.log(`SLOW ${id} ${JSON.stringify(pump)} ${Math.round(took)} ms`);
        const good = graph.files[`good.${endingOf(id)}`];
        if (good?.problem) console.log(`LOST ${id} ${JSON.stringify(pump)} ${good.problem}`);
      }
    },
    60_000,
  );
});
