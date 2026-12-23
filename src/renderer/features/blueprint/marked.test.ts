import { expect, test } from 'vitest';
import { placeMarks } from './marked';
import { atlasOf } from './model/atlas';
import { buildScene } from './model/scene';
import type { Scope } from './model/scope';
import { makeGraph, OTHERS } from './model/testing';

const atlas = atlasOf(
  makeGraph(
    {
      'src/app/App.ts': 'App:component',
      'src/lib/steep.ts': 'steep round',
      'src/lib/store.ts': 'read',
      ...OTHERS,
    },
    ['App>steep calls 5', 'steep>round calls 2', 'App>read calls 3'],
  ),
);
const [APP, STEEP, ROUND] = [
  'src/app/App.ts#App',
  'src/lib/steep.ts#steep',
  'src/lib/steep.ts#round',
] as const;
const place = (scope: Scope, wires: Array<[string, string]>) =>
  placeMarks(buildScene(atlas, scope), atlas, {
    debug: {
      boxes: {
        [APP]: { color: 'brown', look: 'way' },
        [STEEP]: { color: 'brown', look: 'way' },
        [ROUND]: { color: 'brown', label: 'Paused' },
      },
      wires: wires.map(([from, to]) => ({ from, to, color: 'brown' })),
    },
    breakpoints: { boxes: { [STEEP]: { color: 'red', look: 'point', label: 'Breakpoint' } }, wires: [] },
  });

test('a function that is on the sheet has the mark itself, and the wire to it is lit', () => {
  const { boxes, wires } = place({ at: 'file', path: 'src/lib/steep.ts' }, [[STEEP, ROUND]]);
  expect(boxes.get(ROUND)).toEqual([{ look: 'here', color: 'brown', says: 'Paused' }]);
  expect(boxes.get(STEEP)?.map((m) => m.look)).toEqual(['way', 'point']);
  expect(wires.size).toBe(1);
  expect([...wires.values()][0]?.back).toBeUndefined();
});
test('one that is not showing passes it to the box around it, which says for whom', () => {
  const { boxes, rows, wires } = place({ at: 'project' }, [
    [APP, STEEP],
    [STEEP, ROUND],
  ]);
  const lib = [...boxes].find(([, marks]) => marks.some((m) => m.look === 'here'));
  expect(lib?.[0]).not.toContain('#');
  // The loudest edge wins, and the dot is there beside it.
  expect(lib?.[1].map((m) => m.says)).toEqual(['Paused in round', 'Breakpoint in steep']);
  expect(rows.get('src/lib/steep.ts')?.map((m) => m.look)).toEqual(['here', 'point']);
  // Between two functions in the same box there is nothing to light up.
  expect(wires.size).toBe(1);
});
test('coming back out of a call runs over the same wire, the other way', () => {
  const { wires } = place({ at: 'file', path: 'src/lib/steep.ts' }, [[ROUND, STEEP]]);
  expect([...wires.values()][0]?.back).toBe(true);
});
