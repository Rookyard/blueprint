// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Field, type TownProject } from '../../../field';
import { type FakeScreen, fakeScreen } from '../../../field/fake-screen';
import { doorOf, shapeOf } from '../../../field/town';
import { themes } from '../../../styles/themes';
import { inTown } from '../../home/in-town';
import { roomOf } from './art';
import { type Plan, setDown } from './index';
import { FILES, SiteScene } from './scene';
import {
  ANSWERS,
  answersIn,
  BEATS,
  builtOf,
  goalsFor,
  grow,
  hangsAt,
  nothing,
  spreadAt,
  standsAt,
  viewIn,
  viewOut,
} from './score';

const EMPTY: Plan = {
  id: 'one',
  name: '',
  language: null,
  baseplate: false,
  message: '',
  settled: { name: false, place: false, language: false, baseplate: false, message: false },
};
type Answer = (plan: Plan) => Plan;
const settle = (plan: Plan, part: keyof Plan['settled'], more: Partial<Plan> = {}): Plan => ({
  ...plan,
  ...more,
  settled: { ...plan.settled, [part]: true },
});
const ANSWER: Answer[] = [
  (p) => settle(p, 'name', { name: 'Bird book' }),
  (p) => settle(p, 'place'),
  (p) => settle(p, 'language', { language: 'rust' }),
  (p) => settle(p, 'baseplate', { baseplate: true }),
  (p) => settle(p, 'message', { message: 'Count the birds' }),
];
const FULL = ANSWER.reduce((plan, answer) => answer(plan), EMPTY);

describe('the parts of the site', () => {
  it('get to the same place whatever comes first, and back to nothing', () => {
    const orders = [
      [0, 1, 2, 3, 4],
      [4, 3, 2, 1, 0],
      [2, 4, 0, 3, 1],
    ];
    for (const order of orders) {
      let plan = EMPTY;
      let parts = nothing();
      for (const i of order) {
        plan = ANSWER[i]?.(plan) ?? plan;
        // The next answer never waits for the last one.
        parts = grow(parts, goalsFor(plan), 90);
      }
      for (let i = 0; i < 40; i++) parts = grow(parts, goalsFor(plan), 50);
      expect(parts).toEqual({
        ...nothing(),
        sign: 1,
        fence: 1,
        walls: 1,
        flag: 1,
        plate: 1,
        letter: 1,
        stakes: 0,
      });
      for (let i = 0; i < 40; i++) parts = grow(parts, goalsFor(EMPTY), 50);
      expect(parts).toEqual(nothing());
    }
  });
  it('only show what was said', () => {
    expect(goalsFor({ ...EMPTY, baseplate: true }).plate).toBe(0);
    expect(goalsFor(settle(EMPTY, 'baseplate')).plate).toBe(0);
    expect(goalsFor(settle(EMPTY, 'message', { message: '  ' })).letter).toBe(0);
    expect(goalsFor(settle(EMPTY, 'language')).flag).toBe(0);
    expect(goalsFor({ ...EMPTY, name: 'B' }).sign).toBe(1);
  });
  it('build higher with every answer, and are done after the last one', () => {
    const heights = Array.from({ length: ANSWERS + 1 }, (_, i) => standsAt(i));
    expect(heights).toEqual(heights.toSorted((a, b) => a - b));
    expect([heights[0], heights.at(-1)]).toEqual([0, 1]);
    expect(answersIn(FULL)).toBe(ANSWERS);
  });
  it('know a wall for every language, and for none', () => {
    expect(builtOf(null)).toEqual({ material: 'planks', hue: null });
    expect(builtOf('rust').material).toBe('plates');
  });
});

describe('setting it down', () => {
  const site = { zoom: 5, at: 130, down: 0 };
  it('takes 3 to 4 seconds, with its beats in order', () => {
    const { across, hooked, lifted, opened, lowers, lands, sign, light, in: enters, inside } = BEATS;
    expect(inside).toBeGreaterThanOrEqual(3000);
    expect(inside).toBeLessThanOrEqual(4000);
    const order = [hooked, across, lifted, lowers, opened, lands, sign, light, enters, inside];
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect([spreadAt(0), spreadAt(across)]).toEqual([0, 1]);
    expect([hangsAt(0), hangsAt(lifted), hangsAt(lands)]).toEqual([0, 1, 0]);
  });
  it('starts at the site, ends in the town, and never jumps on the way', () => {
    expect(viewOut(0, site, 300)).toEqual(site);
    expect(viewOut(BEATS.opened, site, 300)).toEqual({ zoom: 1, at: 300, down: 0 });
    let last = site;
    for (let t = 0; t <= BEATS.in; t += 16) {
      const view = viewOut(t, site, 300);
      expect(view.zoom).toBeLessThanOrEqual(last.zoom);
      expect(last.zoom / view.zoom).toBeLessThan(1.06);
      expect(Math.abs(view.at - last.at)).toBeLessThan(9);
      last = view;
    }
  });
  it('goes in until the door is bigger than the window', () => {
    const screen = { width: 480, height: 300, ground: 258 };
    const door = { x: 3, up: 0, width: 3, height: 7 };
    expect(viewIn(BEATS.in, screen, door, 300)).toEqual({ zoom: 1, at: 300, down: 0 });
    const { zoom, at, down } = viewIn(BEATS.inside, screen, door, 300);
    const middle = at + door.x * zoom;
    expect(middle - (door.width * zoom) / 2).toBeLessThan(0);
    expect(middle + (door.width * zoom) / 2).toBeGreaterThan(screen.width);
    expect(screen.ground + down).toBeGreaterThan(screen.height);
    expect(screen.ground + down - door.height * zoom).toBeLessThan(0);
  });
});

describe('the picture', () => {
  /** In dots. */
  const WIDTH = 360;
  let screen: FakeScreen;
  beforeEach(() => {
    screen = fakeScreen();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const idOf = (shape: string) =>
    Array.from({ length: 400 }, (_, i) => `site ${i}`).find((id) => shapeOf(id) === shape) ?? '';
  const townOf = (id: string): TownProject[] =>
    inTown([
      { id, name: '', files: FILES, today: true },
      ...['tide', 'recipes', 'shop'].map((name) => ({ id: name, name, files: 90 })),
    ]);
  const make = (plan: Plan, calm = false) => {
    // Only the last picture is kept: there are thousands.
    let shown: ImageData | null = null;
    const canvas = document.createElement('canvas');
    const pen = { putImageData: (image: ImageData) => (shown = image) };
    canvas.getContext = (() => pen) as unknown as HTMLCanvasElement['getContext'];
    const field = new Field(canvas, { frame: document.createElement('div'), calm });
    screen.resize(1080, 720);
    field.setProjects(townOf(plan.id));
    field.setSky(themes.day.sky);
    // The left part of the window.
    const scene = new SiteScene(field, plan, themes.day, calm, () => ({
      x: 0,
      y: 0,
      width: 594,
      height: 720,
    }));
    field.hold();
    return { field, scene, last: () => new Uint32Array(shown?.data.buffer.slice(0) ?? new ArrayBuffer(0)) };
  };
  /** Where two pictures differ, from left to right and from top to bottom. */
  const differ = (a: Uint32Array, b: Uint32Array, width: number) => {
    const at: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) at.push({ x: i % width, y: Math.floor(i / width) });
    return at;
  };

  it('is the same after the same answers in another order', () => {
    const id = idOf('gable');
    const play = (order: number[]) => {
      const { field, scene, last } = make({ ...EMPTY, id });
      let plan: Plan = { ...EMPTY, id };
      for (const i of order) {
        plan = ANSWER[i]?.(plan) ?? plan;
        scene.setPlan(plan);
        field.step(300);
      }
      field.step(12_000);
      expect(scene.settled).toBe(true);
      return last();
    };
    const [a, b] = [play([0, 1, 2, 3, 4]), play([4, 2, 3, 1, 0])];
    expect(differ(a, b, WIDTH)).toEqual([]);
  });
  it('goes back to an empty lot when everything is taken back', () => {
    const { field, scene, last } = make({ ...FULL, id: idOf('flat') });
    field.step(9600);
    scene.setPlan({ ...EMPTY, id: idOf('flat') });
    field.step(12_000);
    const other = make({ ...EMPTY, id: idOf('flat') });
    other.field.step(21_600);
    expect(differ(last(), other.last(), WIDTH)).toEqual([]);
  });

  it.each([
    'gable',
    'tower',
    'tank',
    'shop',
    'clock',
    'mill',
    'barn',
    'dome',
    'cinema',
    'greenhouse',
    'shed',
    'flat',
  ])('ends on the town as the home screen draws it, dot for dot: %s', async (shape) => {
    const plan = { ...FULL, id: idOf(shape) };
    const { field, scene, last } = make(plan);
    field.step(1600);
    const there = scene.fly(Promise.resolve(), () => {});
    await Promise.resolve();
    field.step(BEATS.in - 4);
    expect(scene.beat).toBeLessThan(BEATS.in);
    const home = make(plan);
    home.field.setLayer(null);
    home.field.look(null);
    home.field.placeSun(null);
    home.field.step(1600);
    home.field.step(BEATS.in - 4);
    const b = field.building(plan.id);
    if (!b) throw new Error('No building');
    const door = doorOf(b);
    // Only the light over the door is new.
    const others = differ(last(), home.last(), WIDTH).filter(
      ({ x }) => x < b.x + Math.round(door.x) || x >= b.x + Math.round(door.x) + Math.round(door.width),
    );
    expect(others).toEqual([]);
    field.step(900);
    expect(await there).toBe(true);
  });
  it('waits in the town until the project is open', async () => {
    const { field, scene } = make({ ...FULL, id: idOf('gable') });
    field.step(6000);
    let open = () => {};
    const beats: string[] = [];
    const there = scene.fly(new Promise<void>((done) => (open = done)), (beat) => beats.push(beat));
    field.step(20_000);
    expect(scene.beat).toBe(BEATS.in);
    expect(beats).toEqual(['covered', 'signs', 'sign']);
    open();
    await Promise.resolve();
    field.step(BEATS.inside - BEATS.in + 40);
    expect(await there).toBe(true);
    expect(beats.at(-1)).toBe('in');
  });
  it('goes back to the questions when the project could not be made', async () => {
    const { field, scene } = make({ ...FULL, id: idOf('gable') });
    field.step(6000);
    let fail = (_: Error) => {};
    const there = scene.fly(new Promise<void>((_, no) => (fail = no)), () => {});
    field.step(1400);
    fail(new Error('The drive is full.'));
    await Promise.resolve();
    await Promise.resolve();
    field.step(1400);
    expect(await there).toBe(false);
    expect(scene.flying).toBe(false);
  });
  it('is over a moment after a key', async () => {
    const { field, scene } = make({ ...FULL, id: idOf('gable') });
    field.step(6000);
    const there = scene.fly(Promise.resolve(), () => {});
    await Promise.resolve();
    field.step(700);
    scene.skip();
    field.step(400);
    expect(await there).toBe(true);
  });
  it('stands there at once without movement', () => {
    const { field, scene } = make({ ...FULL, id: idOf('gable') }, true);
    field.step(16);
    expect(scene.settled).toBe(true);
    scene.setPlan({ ...EMPTY, id: idOf('gable') });
    expect(scene.settled).toBe(true);
  });
  it('has a window to read at in every building, inside of its walls', () => {
    const { field } = make(FULL);
    for (let i = 0; i < 60; i++) {
      field.setProjects([{ id: `site ${i}`, name: '', files: FILES }]);
      const b = field.building(`site ${i}`);
      if (!b) throw new Error('No building');
      const room = roomOf(b, 1);
      expect(room.up).toBeGreaterThanOrEqual(0);
      expect(room.x).toBeGreaterThan(-b.width * 0.2);
      expect(room.x + room.width).toBeLessThan(b.width * 1.2);
    }
  });
});

it('only waits for the project when there is no picture', async () => {
  let done = false;
  await setDown({ plan: FULL, ready: Promise.resolve().then(() => (done = true)) });
  expect(done).toBe(true);
  await expect(setDown({ plan: FULL, ready: Promise.reject(new Error('No')) })).resolves.toBeUndefined();
});
