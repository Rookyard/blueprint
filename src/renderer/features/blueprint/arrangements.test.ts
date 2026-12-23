// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import {
  dragged,
  forgetArrangements,
  isUntidy,
  layoutFor,
  rememberMoved,
  startMove,
  undoMove,
} from './arrangements';
import { atlasOf } from './model/atlas';
import { buildScene } from './model/scene';
import { makeGraph } from './model/testing';

const files = { 'src/a.ts': 'one two', 'src/b.ts': 'three' };
const draw = (more: Record<string, string> = {}) =>
  buildScene(atlasOf(makeGraph({ ...files, ...more }, ['one>three'])), { at: 'file', path: 'src/a.ts' });
const drag = (scene: ReturnType<typeof draw>, box: string, x: number, y: number) => {
  startMove('p', scene, box);
  dragged('p', scene, box, { x: x / 2, y: y / 2 });
  dragged('p', scene, box, { x, y });
  rememberMoved('p', scene, box);
};
beforeEach(() => {
  localStorage.clear();
  forgetArrangements();
});

it('puts dragged boxes back, one at a time, as if nobody had touched them', () => {
  const scene = draw();
  const [box = '', other = ''] = scene.boxes.map((b) => b.id);
  const before = layoutFor('p', scene, '').layout;
  drag(scene, box, 900, 900);
  drag(scene, other, 50, 700);
  drag(scene, box, 10, 20);
  expect(undoMove('p', scene)?.layout.places.get(box)).toEqual({ x: 900, y: 900 });
  // Closing the app now would bring back what's on the screen.
  const [kept] = Object.values(JSON.parse(localStorage.getItem('blueprint.places.p') ?? '{}'));
  expect(kept).toEqual({ [box]: [900, 900], [other]: [50, 700] });
  expect(undoMove('p', scene)?.box).toBe(other);
  expect(undoMove('p', scene)?.layout).toBe(before);
  expect(undoMove('p', scene)).toBeNull();
  expect(isUntidy('p', scene)).toBe(false);
  expect(localStorage.getItem('blueprint.places.p')).toBe('{}');
});

it('moves only that box when the code changed since', () => {
  const scene = draw();
  const [box = ''] = scene.boxes.map((b) => b.id);
  const before = layoutFor('p', scene, '').layout.places.get(box);
  drag(scene, box, 900, 900);
  const next = draw({ 'src/a.ts': 'one two four' });
  layoutFor('p', next, '');
  const back = undoMove('p', next)?.layout;
  expect(back?.places.get(box)).toEqual(before);
  expect(back?.places.size).toBe(next.boxes.length);
});
