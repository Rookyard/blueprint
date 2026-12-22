import { expect, it } from 'vitest';
import type { ProjectGraph } from '../../shared';
import { applyDelta, emptyGraph } from './store';
import { readProject } from './testing';

/** A small project in five languages, where everything leans on something else. */
const files: Record<string, string> = {
  'package.json': '{"name":"shop"}',
  'web/teas.ts':
    'export interface Keeper { keep(tea: string): void }\nexport class Shelf implements Keeper {\n  keep(tea: string) { note(tea); }\n}\nexport function note(tea: string) { return tea; }',
  'web/index.ts': "export * from './teas';\nexport { start as begin } from './start';",
  'web/start.ts':
    "import { type Keeper, note, Shelf } from './index';\nexport function start() { fill(new Shelf()); }\nfunction fill(keeper: Keeper) { keeper.keep(note('mint')); }",
  'web/App.vue':
    '<script setup lang="ts">\nimport { begin } from \'./index\';\nconst go = () => begin();\n</script>\n<template><b @click="go">Go</b></template>',
  'tools/shelf.py':
    'class Shelf:\n    def keep(self, tea):\n        return note(tea)\n\ndef note(tea):\n    return tea',
  'tools/main.py':
    'from tools.shelf import Shelf, note\n\ndef main():\n    shelf = Shelf()\n    shelf.keep(note(1))',
  'go.mod': 'module shop\n',
  'main.go':
    'package main\n\nimport "shop/tea"\n\nfunc main() {\n\ts := tea.New()\n\ts.Keep("mint")\n\tfill(s)\n}\n\nfunc fill(k tea.Keeper) { k.Keep("rose") }\n',
  'tea/shelf.go':
    'package tea\n\ntype Shelf struct{}\n\nfunc New() *Shelf { return &Shelf{} }\n\nfunc (s *Shelf) Keep(tea string) { note(tea) }\n',
  'tea/keeper.go': 'package tea\n\ntype Keeper interface{ Keep(tea string) }\n\nfunc note(tea string) {}\n',
  'java/shop/Main.java':
    'package shop;\nimport shop.tea.*;\nclass Main {\n  void run() { Shelf shelf = new Shelf(); shelf.keep("mint"); fill(shelf); }\n  void fill(Keeper keeper) { keeper.keep("rose"); }\n}',
  'java/shop/tea/Shelf.java':
    'package shop.tea;\npublic class Shelf implements Keeper {\n  public void keep(String tea) { note(tea); }\n  void note(String tea) {}\n}',
  'java/shop/tea/Keeper.java': 'package shop.tea;\npublic interface Keeper {\n  void keep(String tea);\n}',
  'ios/Main.swift':
    'struct Main: View {\n  let shelf = Shelf()\n  var body: some View { Row().onTap { start(shelf) } }\n}\nstruct Row: View { var body: some View { Text("") } }\nfunc start(_ keeper: Keeper) { keeper.keep("mint") }',
  'ios/Shelf.swift':
    'class Shelf: Keeper {\n  func keep(_ tea: String) { note(tea) }\n}\nextension Shelf { func note(_ tea: String) {} }',
  'ios/Keeper.swift':
    'protocol Keeper { func keep(_ tea: String) }\nextension Keeper { func fill() { keep("rose") } }',
};
const settled = ({ files, symbols, wires, areas }: ProjectGraph) => ({ files, symbols, wires, areas });

it('ends up the same after any changes as when read afresh', async () => {
  let seed = 4;
  const any = (below: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % below;
  };
  const now: Record<string, string> = { ...files };
  const { service, deltas, write } = readProject(files);
  await service.get();
  let told = emptyGraph();
  const listen = () => {
    for (const delta of deltas) told = applyDelta(told, delta);
  };
  listen();
  const paths = Object.keys(files).filter((path) => path !== 'package.json');
  for (let step = 0; step < 150; step++) {
    const path = paths[any(paths.length)]!;
    const text = now[path] ?? files[path]!;
    const words = [...text.matchAll(/\b(?:keep|Keep|note|Shelf|Keeper|fill|start|New)\b/g)].map((m) => m[0]);
    const word = words[any(words.length || 1)] ?? 'none';
    const next = [
      null,
      files[path]!,
      files[path]!,
      `\n${text}`,
      text.replaceAll(new RegExp(`\\b${word}\\b`, 'g'), `${word}Two`),
      text.replace(new RegExp(`\\b${word}\\b`), 'other'),
      `${text}\n`,
    ][any(7)]!;
    if (now[path] === next || (next === null && now[path] === undefined)) continue;
    if (next === null) delete now[path];
    else now[path] = next;
    await write({ [path]: next });
    listen();
    const graph = settled(await service.get());
    expect(settled(told), `what was told after step ${step}, ${path}`).toEqual(graph);
    if (step % 5 !== 0) continue;
    const fresh = settled(await readProject(now).service.get());
    expect(graph, `step ${step}, ${path}`).toEqual(fresh);
  }
}, 60_000);
