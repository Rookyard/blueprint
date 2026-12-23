/**
 * Plays the film of the very first start on a `Field` that can be seen through: the desktop is there
 * first, then paper, boxes, a town, a day, and in the end the window. The score says when and where, the
 * field draws the sky and the town, and this ties them together. Everything follows the field's clock.
 */
import type { Direction, Field, LayerFrame } from '../../../field';
import { type Dots, ink, type Shape } from '../../../field/dots';
import { drawBird } from '../../../field/sky';
import { type Theme, themes } from '../../../styles/themes';
import { between, clamp, easeBoth, easeIn, easeOut, lerp, type Point } from '../score';
import { drawLine, hangName, type Line } from './name';
import {
  drawBox,
  drawCursor,
  drawDust,
  drawGrid,
  drawNet,
  drawTogether,
  NOTHING,
  type PaperInks,
  pointOn,
  rollOut,
} from './paint';
import {
  AHEAD,
  BEATS,
  BOXES,
  beatsFor,
  closeness,
  DISSOLVES,
  DRAWS,
  fallen,
  groundWakes,
  hopAt,
  landsAt,
  lengthOf,
  letsGoAt,
  netAt,
  opensAt,
  PULL,
  paperInks,
  type Rect,
  rectAt,
  rollAt,
  SKIPS,
  START,
  skiesTo,
  writes,
} from './score';

export interface Options {
  field: Field;
  /** The person's own theme at this time of day. */
  theme: Theme;
  name: string;
  /** Where the window stands in the picture, in CSS pixels, and how round its corners are. */
  place: () => Rect & { corner: number };
  /** Is the app behind it ready? The cursor blinks until it is, but not forever. */
  ready: () => boolean;
  /** Nothing of the desktop can be seen any more, so the window can come up behind the picture. */
  onCovered: () => void;
  /** In a moment the window will be seen. Its first question can come in. */
  onLanding: () => void;
  /** The last dot has left the screen. */
  onGone: () => void;
}
export interface Playing {
  skip: () => void;
  stop: () => void;
}

/** The longest the cursor blinks while the app isn't ready. */
const PATIENCE = 4000;
/** A frame later than this is one that people see. */
const LATE = 25;
const AWAY: Shape = { x: -99, y: -99, w: 1, h: 1, round: 0 };

/**
 * Made-up houses for a town that's worth lighting. The name decides what kind each one is, its files how
 * tall. Low ones stand in the middle, where the big name hangs over them.
 */
const HOUSES: Array<[name: string, files: number]> = [
  ['lantern', 400],
  ['station', 3000],
  ['ledger', 140],
  ['violet', 400],
  ['ember', 90],
  ['quill', 500],
  ['bakery', 120],
  ['tower', 2400],
  ['ferry', 900],
];
export const TOWN = HOUSES.map(([name, files]) => ({ id: `first ${name}`, name: '', files }));

export function playFilm(options: Options): Playing {
  const { field, theme, name, onCovered, onLanding, onGone } = options;
  const skies = skiesTo(theme.id).map((id) => themes[id]);
  const beats = beatsFor(skies.length);
  const blue = paperInks(themes.cyanotype);
  const paper: PaperInks = {
    paper: ink(blue.paper),
    line: ink(blue.line),
    grid: ink(blue.grid),
    deep: ink(blue.deep),
    back: ink(blue.back),
    heads: blue.heads.map(ink),
  };
  const lamp = ink(themes.night.sky.window);
  /** The inks of the name: at night, and then under each sky. */
  const nameInks = [themes.night, ...skies].map((t) => ink(t.colors.frameInk));
  const edge = ink(theme.sky.town);

  let time = 0;
  let clock = 0;
  let waited = 0;
  let skipped = -1;
  /** How far the picture was drawn together when they skipped. */
  let skippedFrom: Rect | null = null;
  let over = false;
  let sky = -1;
  let laidOut = '';
  let line: Line | null = null;
  let cursor: Shape = AWAY;
  let was: Point | null = null;
  /** How far the wire has come, from left to right. */
  let reach = -1;
  let source = new Uint32Array(0);
  const passed = { covered: false, night: false, landing: false, wired: false };

  const screen = () => {
    const { width, height, ground, size } = field.measure();
    return { width, height, ground, size };
  };
  /** Things that depend on how many dots there are. */
  const layOut = () => {
    const { width, height } = screen();
    const key = `${width}x${height}`;
    if (key === laidOut) return;
    laidOut = key;
    line = null;
    source = new Uint32Array(width * height);
  };
  /** The name's place needs the poles, and those stand once the town was drawn. */
  const hang = () => {
    if (line) return line;
    line = hangName(field, name, theme.sky.sunHeight);
    return line;
  };

  const direction: Direction = {
    house: (x) => easeOut((time - groundWakes(x / screen().width)) / 300),
    pole: (x) => easeOut((time - 180 - groundWakes(x / screen().width)) / 320),
    get wire() {
      return reach;
    },
    lit: (x) => (reach < 0 ? 0 : clamp((reach - x) / (screen().width * 0.035))),
  };

  /** Half a cursor, in dots. */
  const block = (height: number) => {
    // With the thick wire it's a thick pen.
    const big = time >= BEATS.wire ? 1.5 : 1;
    return {
      w: Math.max(1, Math.round(height * 0.0065 * big)),
      h: Math.max(3, Math.round(height * 0.0145 * big)),
    };
  };

  /** Where the cursor wants to be. Null once it's the sun. */
  const aim = (): Point | null => {
    const { width, height, ground } = screen();
    const start = { x: START.x * width, y: START.y * height };
    if (time < BEATS.pen) return { x: start.x, y: start.y - hopAt(time) * height * 0.13 };
    if (time < BEATS.fall) {
      const net = netAt(time, width, height);
      // It follows the newest wire, and crosses the box at the end of it to where the next one starts.
      const mine = net.wires.filter((w, i, all) => all.findLastIndex((o) => o.to === w.to) === i);
      const at = mine.findLastIndex((w) => time >= w.starts);
      const now = mine[at];
      const next = mine[at + 1];
      if (!now) return start;
      const t = (time - now.starts) / now.lasts;
      if (t < 1) return pointOn(now.path, lengthOf(now.path) * easeOut(t * 0.9 + t * t * 0.1));
      const from = now.path.at(-1) ?? start;
      const box = net.boxes[now.to];
      const to = next?.path[0] ?? (box ? { x: box.x + box.width / 2 + width * 0.02, y: box.y } : from);
      const cross = easeBoth(between(time, now.starts + now.lasts, next?.starts ?? BEATS.stepped));
      return { x: lerp(from.x, to.x, cross), y: lerp(from.y, to.y, cross) };
    }
    if (time < BEATS.wire) {
      // It falls with the boxes and runs on to the next town.
      const net = netAt(BEATS.fall, width, height).boxes.at(-1);
      const from = { x: (net?.x ?? width) + width * 0.05, y: net?.y ?? 0 };
      const t = between(time, BEATS.fall + 120, BEATS.fall + 760);
      return { x: lerp(from.x, width + 20, easeIn(t)), y: lerp(from.y, ground - 4, easeOut(t * 1.1) ** 2) };
    }
    const path = hang();
    if (!path) return null;
    const up = path.at(0);
    if (time < BEATS.climb) {
      const x = lerp(-6, up.x, between(time, BEATS.wire, BEATS.climb) ** 0.9);
      return { x, y: field.wireAt(x) };
    }
    return path.at(writes(time) * path.length);
  };

  /** From the pole at the end of the wire up into the sky. On the way it turns into the sun. */
  const leap = (): Shape => {
    const { height } = screen();
    const from = line?.at(line.length) ?? { x: 0, y: 0 };
    const small = block(height);
    const crouch = easeOut(between(time, BEATS.down, BEATS.jump));
    if (time < BEATS.jump)
      return {
        ...from,
        y: from.y - small.h * (1 - crouch * 0.4),
        w: small.w * (1 + crouch * 0.5),
        h: small.h * (1 - crouch * 0.4),
        round: 0,
      };
    const sun = field.sunSpot(skies[0]?.sky.sunHeight);
    const t = between(time, BEATS.jump, BEATS.light);
    const grow = easeOut(t);
    return {
      x: lerp(from.x, sun.x, easeBoth(t)),
      y: lerp(from.y - small.h, sun.y, t ** 1.6) - Math.sin(Math.PI * t ** 0.75) * height * 0.24,
      w: lerp(small.w, sun.r, grow),
      h: lerp(small.h, sun.r, grow),
      round: easeOut(between(t, 0.05, 0.6)),
    };
  };
  /** The sun under the sky that's printed now: from where the last one left it to its own place. */
  const sunNow = (): Shape | null => {
    const now = skies[sky]?.sky;
    const beat = beats.skies[sky];
    if (!now || !beat) return null;
    if (sky === 0 && time < BEATS.light) return leap();
    const { height } = screen();
    const spot = field.sunSpot();
    const before = field.sunSpot(skies[sky - 1]?.sky.sunHeight);
    const t = easeBoth(between(time, beat.at, beat.at + beat.ms + 100));
    if (t >= 1 && sky === skies.length - 1) return null;
    // The moon doesn't take over from the sun. It rises itself.
    const from = now.star ? height : before.y;
    return { x: spot.x, y: sky ? lerp(from, spot.y, t) : spot.y, w: spot.r, h: spot.r, round: 1 };
  };

  /** Everything that happens at a moment, before the picture for that moment is drawn. */
  const move = (delta: number) => {
    layOut();
    clock += delta;
    if (skipped >= 0) {
      skipped += delta;
      return;
    }
    const next = time + delta;
    if (time < BEATS.quiet && next >= BEATS.quiet && !options.ready() && waited < PATIENCE) {
      waited += delta;
      return;
    }
    time = next;
    watchPace();
    if (time >= BEATS.rolled && !passed.covered) {
      passed.covered = true;
      onCovered();
    }
    if (time >= BEATS.night && !passed.night) {
      passed.night = true;
      field.borrowSun(AWAY);
      field.direct(direction);
      field.setSky(themes.night.sky, { wipe: 'rise', ms: BEATS.nightDone - BEATS.night });
    }
    const due = beats.skies.findLastIndex((s) => time >= s.at);
    if (due > sky) {
      sky = due;
      const { width, height } = screen();
      const next = skies[sky];
      // It prints out from the sun, wherever that is at this moment.
      const from = sky ? field.sunSpot() : leap();
      const moon = next?.sky.star ? field.sunSpot(next.sky.sunHeight) : from;
      if (next)
        field.setSky(next.sky, {
          wipe: 'spread',
          ms: beats.skies[sky]?.ms,
          origin: { x: moon.x / width, y: Math.min(moon.y, height * 0.86) / height },
        });
    }
    moveCursor(delta);
    if (sky >= 0) field.borrowSun(sunNow());
    if (time >= beats.dissolve - AHEAD && !passed.landing) {
      passed.landing = true;
      onLanding();
    }
    if (time >= beats.end) finish();
  };

  const moveCursor = (delta: number) => {
    const { width, height } = screen();
    if (time >= BEATS.wire) {
      const path = hang();
      const pen = path && time < BEATS.down ? aim() : null;
      const run = path
        ? path.at(path.length).x + width * easeBoth(between(time, BEATS.down, BEATS.down + 420)) * 0.4
        : 0;
      reach = Math.max(reach, pen ? pen.x : run);
    }
    if (time >= BEATS.down) {
      cursor = leap();
      return;
    }
    const to = aim();
    if (!to) return;
    if (time >= BEATS.wire && was && was.x > width) was = null;
    // It hurries after the pen instead of sticking to it, and stretches when it's fast.
    const follow = was && time > BEATS.pen && time < BEATS.wire ? 1 - Math.exp(-delta / 26) : 1;
    const at = was ? { x: lerp(was.x, to.x, follow), y: lerp(was.y, to.y, follow) } : to;
    const speed =
      was && delta > 0
        ? { x: Math.abs(at.x - was.x) / delta, y: Math.abs(at.y - was.y) / delta }
        : { x: 0, y: 0 };
    was = at;
    const { w, h } = block(height);
    // While it writes it stays in shape: nobody could read behind a blot.
    const loose = time < BEATS.climb ? 1 : 0.25;
    const tilt = loose * clamp(speed.x * 0.9, 0, 1) - loose * clamp(speed.y * 0.9, 0, 1) * 0.3;
    cursor = { ...at, w: w * (1 + tilt * 1.6), h: h * (1 - tilt * 0.35), round: 0 };
  };

  /* A computer that can't keep up gets fewer, bigger dots, at two moments where nobody can see the change. */
  const pace = { last: 0, frames: 0, late: 0, looks: 0 };
  const watchPace = () => {
    const now = performance.now();
    const took = now - pace.last;
    pace.last = now;
    if (time < BEATS.paper || time > BEATS.stepped || pace.looks > 1 || took > 400) return;
    pace.frames++;
    if (took > LATE) pace.late++;
    const look = pace.looks ? BEATS.stepped - 60 : BEATS.pen - 20;
    if (time < look) return;
    pace.looks++;
    if (pace.late > pace.frames * 0.4) field.coarser();
    pace.frames = 0;
    pace.late = 0;
  };

  const draw = (frame: LayerFrame) => {
    if (skipped >= 0) return;
    const { dots, printed, ground } = frame;
    const { width, height } = dots;
    if (time < BEATS.nightDone) {
      const close = closeness(time);
      drawGrid(
        dots,
        close,
        { x: START.x * width, y: START.y * height },
        paper,
        passed.night ? printed : null,
      );
      if (time >= BEATS.pen) drawBoxes(dots, close, ground);
    }
    if (time >= BEATS.wire && line) {
      const head = writes(time) * line.length;
      const tail = easeIn(between(time, beats.pull, beats.pull + PULL)) * (line.length + 1);
      if (time >= BEATS.climb && tail < line.length) {
        const now = nameInks[sky + 1] ?? paper.line;
        const before = nameInks[sky] ?? now;
        drawLine(dots, line, tail, head, (i) =>
          sky < 0 || printed(i % width, Math.floor(i / width)) ? now : before,
        );
      }
    }
    if (sky >= 0) drawBirds(frame);
    const shown = time >= BEATS.rolled && (time < BEATS.fall + 760 || time >= BEATS.wire);
    if (shown && (sky < 0 || time < BEATS.light))
      dots.block(cursor, lamp, (x, y) => sky < 0 || !printed(x, y));
  };
  const drawBoxes = (dots: Dots, close: number, ground: number) => {
    const { width, height } = dots;
    const net = netAt(Math.min(time, BEATS.fall), width, height);
    const loose = easeIn(between(time, BEATS.fall - 40, BEATS.fall + 170));
    drawNet(dots, net, time, close, loose, paper);
    // Everything is wired, so once, something goes through all of it.
    const run = between(time, BEATS.stepped - 60, BEATS.fall - 30);
    if (run > 0 && run < 1) {
      for (const { path, from } of net.wires) {
        const at = pointOn(path, lengthOf(path) * clamp(run * 3.4 - Math.max(0, from) * 0.3));
        if (from >= 0) dots.block({ ...at, w: 1, h: 1, round: 0 }, lamp);
      }
    }
    const houses = field.houses();
    for (const [i, box] of net.boxes.entries()) {
      const house = houses[i];
      const since = time - opensAt(i);
      const landed = time - landsAt(i);
      if (since <= 0 || !house) continue;
      const t = clamp(fallen(i, time), -1, 1);
      const turn = easeBoth(between(time, letsGoAt(i), landsAt(i)));
      const place = {
        x: lerp(box.x, house.x + house.width / 2, turn),
        y: lerp(box.y, ground - house.height / 2, t),
        width: lerp(box.width, house.width, turn),
        height: lerp(box.height, house.height, turn),
      };
      const head = paper.heads[i % paper.heads.length] ?? paper.line;
      const look = {
        open: clamp(since / lerp(300, 200, i / BOXES)),
        typed: (since - 180) / lerp(420, 240, i / BOXES),
        share: 1 - clamp(landed / 260),
        seed: i,
        head,
        plugs: 1 - loose,
      };
      drawBox(dots, place, look, paper);
      if (landed > 0) drawDust(dots, house.x + house.width / 2, ground, house.width / 2, landed, paper.back);
    }
  };
  /** With the first light, a few birds leave the roofs. */
  const drawBirds = ({ dots, ground, inks, printed }: LayerFrame) => {
    for (const [i, house] of field.houses().entries()) {
      if (i % 2) continue;
      const since = time - BEATS.light - 260 - i * 90;
      if (since < 0 || since > 5200) continue;
      const t = since / 1000;
      const x = house.x + house.width / 2 + t * (17 + (i % 3) * 5) * (i > 4 ? 1 : -1);
      const y = ground - house.height - 4 - easeOut(t / 3.4) * (56 + i * 7) - t * 4;
      if (y > 4 && printed(x, y)) drawBird(dots, x, y, clock + i * 330, inks.town);
    }
  };

  /** What's drawn with one dot now: wires on paper, or in the sky and between the poles. */
  const thin = (): Set<number> => {
    if (time < BEATS.wire) return new Set([paper.line]);
    const now = skies[sky] ?? themes.night;
    return new Set([ink(now.colors.frameInk), ink(now.sky.town)]);
  };
  const finishDots = (dots: Dots, still: Uint32Array) => {
    // Hills reach this high above the ground.
    const sky = { still, to: screen().ground - 48 };
    const { width, height, data } = dots;
    const whole = { x: 0, y: 0, width, height };
    if (skipped >= 0) {
      const t = clamp(skipped / SKIPS);
      const to = windowAt();
      const corner = to.corner * easeOut(t);
      drawTogether(
        source,
        dots,
        rectAt(skippedFrom ?? whole, to, easeBoth(t)),
        {
          corner,
          edge,
          edged: 1,
          gone: clamp((t - 0.62) / 0.36),
        },
        sky,
        thin(),
      );
      if (t >= 1) {
        data.fill(NOTHING);
        finish();
      }
      return;
    }
    if (time < BEATS.rolled) {
      if (time < BEATS.paper) data.fill(NOTHING);
      else rollOut(dots, rollAt(time) * width, paper);
      const lit = clock > BEATS.cursor && (time >= BEATS.quiet || (clock - BEATS.cursor) % 1060 < 640);
      if (lit) drawCursor(dots, cursor, lamp, paper.deep);
      return;
    }
    if (time < beats.together) return;
    source.set(data);
    const t = between(time, beats.together, beats.together + DRAWS);
    const to = windowAt();
    const on = easeBoth(t);
    drawTogether(
      source,
      dots,
      togetherNow(),
      {
        corner: to.corner * clamp(on * 1.5),
        edge,
        edged: 1,
        gone: clamp((time - beats.dissolve) / DISSOLVES) * 1.02,
      },
      sky,
      thin(),
    );
    if (time >= beats.end) data.fill(NOTHING);
  };
  const togetherNow = () => {
    const { width, height } = screen();
    const on = easeBoth(between(time, beats.together, beats.together + DRAWS));
    return rectAt({ x: 0, y: 0, width, height }, windowAt(), on);
  };
  const windowAt = () => {
    const { size } = screen();
    const { x, y, width, height, corner } = options.place();
    return { x: x / size, y: y / size, width: width / size, height: height / size, corner: corner / size };
  };

  const finish = () => {
    if (over) return;
    over = true;
    if (!passed.landing) onLanding();
    onGone();
  };

  field.setProjects(TOWN);
  field.setSky(themes.night.sky);
  field.setBlank(paper.paper);
  field.setLayer({
    move,
    draw,
    finish: (dots, still) => {
      // What the last move starts from, should it have to start at the next frame.
      finishDots(dots, still);
      if (skipped < 0 && time < beats.together) source.set(dots.data);
    },
  });

  return {
    skip() {
      if (over || skipped >= 0 || time >= beats.dissolve) return;
      if (time < BEATS.paper) {
        // There's nothing on their screen yet that would have to go anywhere.
        skipped = SKIPS;
        return;
      }
      skipped = 0;
      if (time >= beats.together) skippedFrom = togetherNow();
      if (!passed.covered) onCovered();
      if (!passed.landing) onLanding();
      passed.landing = true;
    },
    stop() {
      over = true;
      field.setLayer(null);
      field.direct(null);
      field.borrowSun(null);
    },
  };
}
