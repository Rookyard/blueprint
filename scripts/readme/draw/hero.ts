/** The banner: a crane in the town sets a box into the blueprint, and the wires find their way. */

import type { Stamp } from '../../../src/renderer/field/dots';
import { ink } from '../../../src/renderer/field/dots';
import { moonStamp, sunStamp } from '../../../src/renderer/field/sky';
import type { Theme } from '../../../src/renderer/styles/themes';
import { PRODUCT } from '../../../src/shared/product';
import { blank, drawn, hex, house, project, reach, realSky, strokes } from './dots';
import { type BoxPlan, fits, measure, type Point, Sheet } from './kit';
import { num } from './type';

const DOT = 4;
const [WIDTH, HEIGHT] = [1280, 480];
const [ACROSS, DOWN] = [WIDTH / DOT, HEIGHT / DOT];
const JIB = 9;

export const stampOf = (stamp: Stamp) =>
  strokes((x, y) => stamp.data[y * stamp.width + x] ?? 0, stamp.width, stamp.height);

export function hero(theme: Theme): string {
  const sheet = new Sheet(
    theme,
    WIDTH,
    HEIGHT,
    `${PRODUCT.name}. See what your coding agents are building. A small town under a wide sky, where a crane sets a box into a drawing of connected boxes.`,
  );
  const dark = theme.sky.star !== null;
  const c = theme.colors;
  const sky = realSky(theme, ACROSS, DOWN, 0.885, [
    project('gable', 60),
    project('shop', 30),
    project('greenhouse', 40),
    project('barn', 90, { pinned: true }),
    project('clock', 20),
    project('flat', 40),
    project('shed', 200),
  ]);
  const { inks, ground } = sky;
  // Black on the night sky can't be seen, so there the crane takes the ink of the horizon.
  const steel = dark ? ink(theme.sky.bands.at(-1) ?? theme.sky.town) : inks.town;
  const dots: string[] = [sky.bands];

  if (dark) {
    // Three groups of stars take turns. No star stands between the letters.
    const groups: string[] = ['', '', ''];
    for (const [i, star] of sky.stars.entries()) {
      if (star.y > 82 || (star.x < 180 && star.y > 18)) continue;
      groups[i % 3] += `M${star.x} ${star.y}.5h1`;
      if (star.big)
        groups[i % 3] +=
          `M${star.x - 1} ${star.y}.5h3M${star.x} ${star.y - 1}.5h1M${star.x} ${star.y + 1}.5h1`;
    }
    for (const [i, d] of groups.entries()) {
      const name = sheet.loop('0%,70%{opacity:1}71%,96%{opacity:.25}', 5200 + i * 1700, { delay: i * -2300 });
      dots.push(`<path class="${name}" stroke="${hex(inks.star)}" d="${d}"/>`);
    }
  }
  const r = 12;
  const sun = { x: 281, y: 24 };
  const disc = dark ? moonStamp(r, inks, 0.4) : sunStamp(r, inks);
  const rises = sheet.enter({
    from: `transform:translate(-26px,${ground - sun.y + r}px)`,
    ms: 2200,
    ease: 'cubic-bezier(.2,.7,.3,1)',
  });
  dots.push(
    `<g class="${rises}"><g transform="translate(${sun.x - r} ${sun.y - r})">${stampOf(disc)}</g></g>`,
  );
  // Clouds go by above the words, one dot at a time.
  for (const [i, [x, y, seconds]] of (
    [
      [24, 3, 420],
      [166, 5, 520],
    ] as const
  ).entries()) {
    const stamp = sky.clouds[[2, 0][i] ?? 0]?.stamp;
    if (!stamp) continue;
    const [right, left] = [ACROSS - x, x + stamp.width];
    const turn = num((right / (right + left)) * 100, 2);
    const name = sheet.loop(
      `0%{transform:none;animation-timing-function:steps(${right})}${turn}%{transform:translateX(${right}px);animation-timing-function:step-end}${Number(turn) + 0.01}%{transform:translateX(${-left}px);animation-timing-function:steps(${left})}to{transform:none}`,
      seconds * 1000,
    );
    dots.push(`<g class="${name}"><g transform="translate(${x} ${y})">${stampOf(stamp)}</g></g>`);
  }
  dots.push(sky.hills);

  // The town comes up from the middle outwards.
  const crane = { x: 307 };
  const comes = (x: number, up: number, late = 0) =>
    sheet.enter({
      from: `transform:translateY(${up}px)`,
      ms: 700,
      delay: 200 + Math.abs(x - ACROSS / 2) * 4 + late,
      ease: `steps(${Math.min(24, up)})`,
    });
  dots.push(`<g class="${comes(crane.x, ground - 2)}">${tower(crane.x, ground, steel)}</g>`);
  const wire = sheet.enter({ from: `transform:translateY(${24}px)`, ms: 700, delay: 500, ease: 'steps(24)' });
  dots.push(`<g class="${wire}">${sky.wire()}</g>`);
  for (const b of sky.buildings) {
    const middle = b.x + b.width / 2;
    if (middle < -20 || middle > ACROSS + 20) continue;
    let inside = house(b, ACROSS, ground, inks, dark ? 0.42 : 0.14, 1);
    // Now and then someone turns a light on or off.
    for (const [i, w] of b.windows.entries()) {
      if ((i * 7 + b.x) % 5 !== 0) continue;
      const on = sheet.loop(
        '0%,44%{opacity:0}45%,88%{opacity:1}89%{opacity:0}',
        9000 + ((i * 2700 + b.x * 130) % 8000),
        {
          delay: 2500 + ((b.x * 97 + i * 1300) % 6000),
        },
      );
      inside += `<path class="${on}" opacity="0" stroke-width="${b.pane}" stroke="${hex(inks.window)}" d="M${b.x + Math.round(w.x)} ${ground - b.height + w.y + b.pane / 2}h${b.pane}"/>`;
    }
    dots.push(`<g class="${comes(middle, reach(b))}">${inside}</g>`);
  }
  dots.push(sky.grass);

  // The blueprint in the sky.
  const size = 28;
  const box = (
    name: string,
    kind: BoxPlan['kind'],
    x: number,
    y: number,
    more: Partial<BoxPlan> = {},
  ): BoxPlan => ({
    name,
    kind,
    x,
    y,
    size,
    w: fits(name, size),
    ...more,
  });
  const timer = box('Timer', 'component', 700, 176, {
    rows: [{ bar: 38, blocks: ['component', 'function'] }],
  });
  const brew = box('brew', 'function', 890, 98, { rows: [{ bar: 30, blocks: ['function', 'value'] }] });
  const clock = box('useClock', 'hook', 884, 262, { short: true });
  const teas = box('teas', 'value', 1078, 152, { rows: [{ bar: 24, blocks: ['value', 'value'] }] });
  const out = (b: BoxPlan): Point => ({ x: b.x + b.w, y: b.y + measure(b).head / 2 });
  const into = (b: BoxPlan): Point => ({ x: b.x, y: b.y + measure(b).head / 2 });

  // The crane: carry one over, let it down, fetch the next one, and stay with it.
  const total = 7600;
  const start = 900;
  const landed = start + total * 0.42;
  const second = start + total * 0.94;
  const middle = brew.x + brew.w / 2;
  const SLING = 20;
  const rest = { x: Math.round((teas.x + teas.w / 2) / DOT) * DOT, y: teas.y - SLING };
  const begin = { x: 1142, y: 48 };
  const at = (px: number) => num(px / DOT, 2);
  const rope = (y: number) => num((y - (JIB + 2) * DOT) / (rest.y - (JIB + 2) * DOT), 3);
  const both = 'animation-timing-function:cubic-bezier(.5,0,.3,1)';
  const high = at(begin.y - rest.y);
  const low = at(brew.y - SLING - rest.y);
  sheet.moving(
    `@keyframes go{0%{transform:translateX(${at(begin.x - rest.x)}px);${both}}25%,56%{transform:translateX(${at(middle - rest.x)}px);${both}}76%,to{transform:none}}` +
      `@keyframes rope{0%,25%{transform:scaleY(${rope(begin.y)});${both}}42%,47%{transform:scaleY(${rope(brew.y - SLING)});${both}}57%,76%{transform:scaleY(${rope(begin.y)});${both}}94%,to{transform:none}}` +
      `@keyframes hook{0%,25%{transform:translateY(${high}px);${both}}42%,47%{transform:translateY(${low}px);${both}}57%,76%{transform:translateY(${high}px);${both}}94%,to{transform:none}}` +
      `@keyframes load{0%{opacity:0;transform:translate(${num(begin.x - middle)}px,${num(begin.y - brew.y + SLING)}px)}4%{opacity:1;transform:translate(${num(begin.x - middle)}px,${num(begin.y - brew.y + SLING)}px);${both}}25%{transform:translate(0,${num(begin.y - brew.y + SLING)}px);${both}}42%,to{transform:none}}` +
      `@keyframes next{0%,71%{opacity:0;transform:translateY(${num(begin.y - rest.y)}px)}76%{opacity:1;transform:translateY(${num(begin.y - rest.y)}px);${both}}94%,to{transform:none}}` +
      `.go,.rope,.hook,.load,.next{animation:${total}ms ${start}ms both}.go{animation-name:go}.rope{animation-name:rope;transform-origin:0 ${JIB + 2}px}.hook{animation-name:hook}.load{animation-name:load}.next{animation-name:next}`,
  );
  const x = rest.x / DOT;
  const y = rest.y / DOT;
  const metal = hex(steel);
  // A block of light on the rope, and under it two cords that hold the box.
  const cords = [1, 2, 3]
    .map((n) => `M${x - n * 2} ${y + n + 1}.5h2M${x + n * 2 - 2} ${y + n + 1}.5h2`)
    .join('');
  dots.push(
    `<g class="${comes(crane.x, ground - 2)}"><g class="go"><path stroke="${metal}" stroke-width="2" d="M${x - 2} ${JIB + 1.5}h4"/><path class="rope" stroke="${metal}" d="M${x - 0.5} ${num((JIB + 2 + y) / 2)}h1" stroke-width="${y - JIB - 2}"/><g class="hook"><path stroke="${metal}" d="${cords}"/><path stroke="${hex(inks.window)}" stroke-width="2" d="M${x - 1.5} ${y + 1}h3"/></g></g></g>`,
  );

  const wires = [
    { d: sheet.way(out(timer), into(brew)), delay: landed + 150 },
    { d: sheet.way(out(timer), into(clock)), delay: landed + 350 },
    { d: sheet.way(out(brew), into(teas)), delay: second + 100 },
  ];
  const line = c.frameInk;
  const crisp: string[] = wires.map(({ d, delay }) =>
    sheet.wire(d, { color: line, width: 4, delay, ms: 650 }),
  );
  // Something travels along the wires, like on the ones in the town.
  for (const [i, { d }] of wires.entries()) {
    const name = sheet.loop(
      '0%{stroke-dashoffset:.06;opacity:1}22%{stroke-dashoffset:-1;opacity:1}22.1%,to{stroke-dashoffset:-1;opacity:0}',
      6400,
      {
        delay: second + 1200 + i * 500,
      },
    );
    crisp.push(
      `<path class="${name}" opacity="0" d="${d}" fill="none" stroke="${theme.sky.sun}" stroke-width="8" pathLength="1" stroke-dasharray=".05 2" stroke-dashoffset=".06"/>`,
    );
  }
  crisp.push(
    sheet.box(timer),
    sheet.box(clock),
    `<g class="next">${sheet.box(teas)}</g>`,
    `<g class="load">${sheet.box(brew)}</g>`,
  );
  for (const [i, point] of [out(timer), into(clock), into(teas)].entries()) {
    const name = sheet.enter({ from: 'opacity:0', ms: 200, delay: i === 2 ? second : landed + i * 350 });
    crisp.push(`<g class="${name}">${sheet.pin(point, line, 7, c.panel)}</g>`);
  }
  for (const point of [into(brew), out(brew)])
    crisp.push(`<g class="load">${sheet.pin(point, line, 7, c.panel)}</g>`);

  crisp.push(
    sheet.text(PRODUCT.name, 60, 196, { size: 128, weight: 700, casl: 1 }, c.frameInk),
    sheet.lines(
      ['See what your coding', 'agents are building.'],
      64,
      262,
      { size: 40, weight: 600 },
      c.frameInk,
      'left',
      1.22,
    ),
  );

  sheet.define(`<clipPath id="edge"><path d="${corners(WIDTH, HEIGHT, 4)}"/></clipPath>`);
  sheet.add(
    `<g clip-path="url(#edge)"><g fill="none" transform="scale(${DOT})">${dots.join('')}</g>${crisp.join('')}</g>`,
  );
  return sheet.toString();
}

/** A sheet whose corners are rounded in whole dots. */
export function corners(width: number, height: number, dot: number): string {
  const steps = [5, 3, 2, 1, 1].map((n) => n * dot);
  const [a = 0, b = 0, d = 0, e = 0, f = 0] = steps;
  const down = [a, b, d, e, f];
  let path = `M${a} 0H${width - a}`;
  const turn = (i: number) => (down[i] ?? 0) - (down[i + 1] ?? 0);
  // Right top, right bottom, left bottom, left top.
  for (let i = 0; i < 5; i++) path += `v${dot}h${turn(i) || 0}`;
  path += `V${height - 5 * dot}`;
  for (let i = 4; i >= 0; i--) path += `h${-turn(i) || 0}v${dot}`;
  path += `H${a}`;
  for (let i = 0; i < 5; i++) path += `v${-dot}h${-turn(i) || 0}`;
  path += `V${5 * dot}`;
  for (let i = 4; i >= 0; i--) path += `h${turn(i) || 0}v${-dot}`;
  return `${path}z`;
}

/** The big crane: a mast of crossed bars, a long arm and a weight behind it. */
function tower(x: number, ground: number, town: number): string {
  const dots = blank(ACROSS, ground + 1);
  const wide = 5;
  for (let y = JIB; y <= ground; y++) {
    dots.set(x, y, town);
    dots.set(x + wide, y, town);
    const step = (ground - y) % 10;
    const across = step < 5 ? step : 10 - step;
    dots.set(x + across, y, town);
  }
  for (let y = ground; y > JIB; y -= 5) dots.rect(x, y, wide + 1, 1, town);
  const left = 214;
  // The arm: two bars with a zigzag between them.
  dots.rect(left, JIB, ACROSS - left - 2, 1, town);
  dots.rect(left + 4, JIB - 3, x - left - 4, 1, town);
  for (let i = 0; i < x - left; i++) {
    const step = i % 6;
    dots.set(left + i, JIB - (step < 3 ? step : 6 - step), town);
  }
  dots.rect(x - 1, JIB - 6, wide + 3, 6, town);
  dots.rect(x + 1, JIB - 8, wide - 1, 2, town);
  dots.rect(ACROSS - 9, JIB, 6, 6, town);
  dots.rect(x + wide + 1, JIB - 3, 8, 1, town);
  // The cabin has its light on.
  dots.rect(x - 6, JIB + 2, 6, 6, town);
  dots.rect(x - 5, JIB + 3, 3, 3, ink('#F6C94F'));
  return drawn(dots);
}
