// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { themes } from '../styles/themes';
import { Dots, ink, mix, Stamp } from './dots';
import type { Field } from './Field';
import { type FakeScreen, fakeScreen } from './fake-screen';
import { moonPhase, moonStamp, skyInks } from './sky';

let screen: FakeScreen;
beforeEach(() => {
  screen = fakeScreen();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const make = (calm = false) => screen.field(calm);
const resize: FakeScreen['resize'] = (...size) => screen.resize(...size);
const count = (data: Uint32Array, color: number) =>
  data.reduce((sum, dot) => sum + (dot === color ? 1 : 0), 0);
const night = themes.night.sky;
const townInk = ink(night.town);

describe('the picture', () => {
  it('uses whole screen pixels for every dot, at every scaling', () => {
    const { field, canvas } = make();
    field.setSky(night);
    for (const scale of [1, 1.25, 1.5, 1.75, 2]) {
      resize(1441, 903, scale);
      const { size, width } = field.measure();
      const pixels = size * scale;
      expect(Math.abs(pixels - Math.round(pixels))).toBeLessThan(1e-9);
      expect(canvas.width).toBe(width);
      expect(Number.parseFloat(canvas.style.width)).toBeCloseTo(width * size, 3);
      expect(width * size).toBeGreaterThanOrEqual(1440.9);
    }
  });
  it('measures again when only the interface scale changes', () => {
    const { field } = make();
    field.setSky(night);
    resize(1440, 900, 1);
    resize(1152, 720, 1.25);
    const { width, size } = field.measure();
    expect(width * size).toBeGreaterThanOrEqual(1152);
    expect(width * size).toBeLessThan(1152 + size);
  });
  it('keeps very large windows affordable', () => {
    const { field } = make();
    resize(3840, 2160);
    const { width, height } = field.measure();
    expect(width * height).toBeLessThan(600_000);
  });
});

describe('words on the sky', () => {
  const inside = (data: Uint32Array, width: number, area: number[], color: number) => {
    const [x0 = 0, y0 = 0, w = 0, h = 0] = area.map((n) => Math.round(n / 3));
    let found = 0;
    for (let y = y0; y < y0 + h; y++)
      for (let x = x0; x < x0 + w; x++) if (data[y * width + x] === color) found++;
    return found;
  };
  const star = ink(night.star ?? '');
  const cloud = ink(night.cloud);
  it('have no stars between them and no cloud behind them, until they leave', () => {
    const { field, last } = make();
    field.setSky(night);
    field.hold();
    field.step(16);
    const { width } = field.measure();
    const area = [0, 0, 600, 90];
    expect(inside(last(), width, area, star)).toBeGreaterThan(3);
    expect(inside(last(), width, area, cloud)).toBeGreaterThan(20);
    field.keepClear([{ x: 0, y: 0, width: 600, height: 90 }]);
    field.step(600);
    expect(inside(last(), width, area, star)).toBe(0);
    expect(inside(last(), width, area, cloud)).toBe(0);
    field.keepClear([]);
    field.step(600);
    expect(inside(last(), width, area, cloud)).toBeGreaterThan(20);
  });
  it('are not crossed by birds', () => {
    const { field, last } = make();
    field.setSky(themes.day.sky);
    field.hold();
    const area = [60, 100, 300, 90];
    field.keepClear([{ x: 60, y: 100, width: 300, height: 90 }]);
    const { width } = field.measure();
    const bird = ink(themes.day.sky.town);
    let seen = 0;
    // Two minutes, which is a few flocks.
    for (let s = 0; s < 240; s++) {
      field.step(500);
      seen += inside(last(), width, area, bird);
    }
    expect(seen).toBe(0);
  });
  it('make a cloud dissolve instead of cutting it out, except in calm motion', () => {
    for (const calm of [false, true]) {
      const { field, last } = make(calm);
      field.setSky(night);
      field.hold();
      field.step(16);
      const { width } = field.measure();
      const full = inside(last(), width, [0, 0, 600, 90], cloud);
      field.keepClear([{ x: 0, y: 0, width: 600, height: 90 }]);
      field.step(16);
      const soon = inside(last(), width, [0, 0, 600, 90], cloud);
      if (calm) expect(soon).toBe(0);
      else expect(soon).toBeGreaterThan(full / 2);
    }
  });
});

describe('the town', () => {
  it('goes away and comes back, also in calm motion', () => {
    for (const calm of [false, true]) {
      const { field, last } = make(calm);
      field.setSky(night);
      field.hold();
      field.step(16);
      const full = count(last(), townInk);
      expect(full).toBeGreaterThan(500);
      field.hideTown();
      field.step(16);
      expect(count(last(), townInk)).toBe(0);
      expect(field.projectAt(300, 350)).toBeNull();
      field.growTown(400);
      field.step(2400);
      expect(count(last(), townInk)).toBeGreaterThan(500);
    }
  });
  it('says where each project stands, and finds it again under the pointer', () => {
    const { field } = make();
    field.setSky(night);
    field.setProjects([
      { id: 'a', name: 'Kettle', files: 20 },
      { id: 'b', name: 'Atlas', files: 900 },
    ]);
    const places = field.places();
    expect(places.map((p) => p.project.id)).toEqual(['a', 'b']);
    for (const { project, box } of places)
      expect(field.projectAt(box.x + box.width / 2, box.y + box.height - 4)?.project.id).toBe(project.id);
  });
});

describe('changing the picture', () => {
  it('starts on one flat ink and ends on exactly the new sky', () => {
    const { field, last } = make();
    field.setBlank('#123456');
    expect(count(last(), ink('#123456'))).toBe(last().length);
    field.hold();
    field.setSky(night, { wipe: 'spread', ms: 600, origin: { x: 0.5, y: 0.5 } });
    field.step(200);
    const part = count(last(), ink('#123456'));
    expect(part).toBeGreaterThan(last().length * 0.2);
    expect(part).toBeLessThan(last().length);
    field.step(500);
    expect(count(last(), ink('#123456'))).toBe(0);
    expect(field.printedCircle()).toBeNull();
  });
  it('spreads outwards from its point', () => {
    const { field, last } = make();
    field.setBlank('#123456');
    field.hold();
    field.setSky(night, { wipe: 'spread', ms: 600, origin: { x: 0.2, y: 0.3 } });
    field.step(250);
    const { width, height } = field.measure();
    const at = (x: number, y: number) => last()[Math.round(y * height) * width + Math.round(x * width)];
    expect(at(0.2, 0.3)).not.toBe(ink('#123456'));
    expect(at(0.95, 0.9)).toBe(ink('#123456'));
  });
  it('stays blank through a resize', () => {
    const { field, last } = make();
    field.setBlank('#123456');
    resize(900, 600);
    expect(count(last(), ink('#123456'))).toBe(last().length);
  });
});

describe('time', () => {
  it('never runs two loops at once, even when a layer changes things while drawing', () => {
    const { field } = make();
    field.setSky(night);
    field.setLayer({
      move: () => field.borrowSun({ x: 20, y: 20, w: 5, h: 5, round: 1 }),
      draw: () => {},
    });
    field.start();
    for (let i = 1; i <= 20; i++) {
      const due = screen.frames.splice(0);
      for (const run of due) run(i * 16);
      expect(screen.frames.length).toBeLessThanOrEqual(1);
    }
    field.destroy();
  });
  /** Runs a layer on a screen whose frames come at these moments. Answers how far each one went. */
  const stepsAt = (moments: number[], move = (_field: Field) => {}) => {
    const { field } = make();
    field.setSky(night);
    const steps: number[] = [];
    field.setLayer({
      move: (delta) => {
        steps.push(delta);
        move(field);
      },
      draw: () => {},
    });
    field.start();
    for (const now of moments) for (const run of screen.frames.splice(0)) run(now);
    field.destroy();
    return steps.slice(1);
  };
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  it('shows fewer pictures on a slow computer, but takes no longer', () => {
    const slow = Array.from({ length: 20 }, (_, i) => 1000 + i * 180);
    expect(sum(stepsAt(slow))).toBeCloseTo(19 * 180, 0);
  });
  it('makes up for one long stall bit by bit, without a jump', () => {
    const moments = [1000, 1500, ...Array.from({ length: 80 }, (_, i) => 1516 + i * 16)];
    const steps = stepsAt(moments);
    expect(sum(steps)).toBeCloseTo((moments.at(-1) ?? 0) - 1000, 0);
    // The stall itself moves things a little further, and every frame after it hardly more than usual.
    expect(steps[0]).toBeLessThanOrEqual(200);
    expect(Math.max(...steps.slice(1))).toBeLessThanOrEqual(24);
    expect(steps.at(-1)).toBe(16);
  });
  it('has nothing to make up for while the page is still empty', () => {
    const moments = [1000, 1700, ...Array.from({ length: 10 }, (_, i) => 1716 + i * 16)];
    let frames = 0;
    const steps = stepsAt(moments, (field) => ++frames < 5 && field.setBlank('#123456'));
    expect(Math.max(...steps.slice(4))).toBe(16);
  });
  it('rests between frames when nothing much happens, and stops when destroyed', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { field, shown } = make();
    field.setSky(night);
    field.start();
    screen.frames.splice(0).forEach((run) => {
      run(16);
    });
    expect(screen.frames).toHaveLength(0);
    const before = shown.length;
    vi.advanceTimersByTime(1000);
    expect(shown.length - before).toBeGreaterThanOrEqual(10);
    expect(shown.length - before).toBeLessThanOrEqual(13);
    field.destroy();
    const after = shown.length;
    vi.advanceTimersByTime(1000);
    expect(shown.length).toBe(after);
  });
  it('draws once and then nothing in calm motion', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { field, shown } = make(true);
    field.setSky(night);
    field.start();
    screen.frames.splice(0).forEach((run) => {
      run(16);
    });
    const before = shown.length;
    vi.advanceTimersByTime(3000);
    expect(shown.length).toBe(before);
  });
});

describe('small drawings', () => {
  it('mixes flat inks', () => {
    expect(mix(ink('#000000'), ink('#ffffff'), 0.5)).toBe(ink('#808080'));
    expect(mix(ink('#102030'), ink('#ffffff'), 0)).toBe(ink('#102030'));
  });
  it('draws a disc that is the same on all four sides', () => {
    const dots = new Dots(41, 41);
    dots.disc(20, 20, 12, 1);
    const span = (get: (i: number) => number | undefined) =>
      Array.from({ length: 41 }, (_, i) => get(i)).filter(Boolean).length;
    expect(span((i) => dots.data[8 * 41 + i])).toBe(span((i) => dots.data[i * 41 + 8]));
    expect(span((i) => dots.data[20 * 41 + i])).toBe(25);
  });
  it('stamps behind what is in front, and never outside the picture', () => {
    const stamp = new Stamp(4, 4);
    stamp.data.fill(7);
    const dots = new Dots(6, 6);
    const front = new Uint8Array(36);
    front[0] = 1;
    stamp.draw(dots, -2, -2, front);
    stamp.draw(dots, 5, 5);
    expect([...dots.data].filter((d) => d === 7)).toHaveLength(4);
    expect(dots.data[0]).toBe(0);
  });
  it("knows tonight's moon", () => {
    expect(moonPhase(new Date('2026-08-28T04:00:00Z'))).toBeCloseTo(0.5, 1);
    const fresh = moonPhase(new Date('2026-08-12T18:00:00Z'));
    expect(Math.min(fresh, 1 - fresh)).toBeLessThan(0.04);
  });
  it('always leaves enough of the moon to see', () => {
    const inks = skyInks(night);
    for (const phase of [0, 0.02, 0.25, 0.5, 0.75, 0.98]) {
      const { data } = moonStamp(20, inks, phase);
      expect(data.filter((dot) => dot === inks.sun).length).toBeGreaterThan(60);
    }
  });
});
