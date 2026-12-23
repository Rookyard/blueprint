/** Where things are in the code: each folder a box, and wires from what uses something to what it uses. */
import type { Theme } from '../../../src/renderer/styles/themes';
import { type BoxPlan, measure, type Point, Sheet } from './kit';
import { num } from './type';

const [WIDTH, HEIGHT] = [1280, 662];
const [SIZE, SMALL] = [27, 25];

interface Part {
  plan: BoxPlan;
  /** What it is, right under the name. */
  what: string;
  /** A folder with what's in it, or the rest of the sentence. */
  rows: Array<[folder: string, what: string] | string>;
}

export function parts(theme: Theme): string {
  const sheet = new Sheet(
    theme,
    WIDTH,
    HEIGHT,
    'The folders of the code as boxes with wires. The screens in src/renderer call the desktop in src/main through src/preload, and that uses src/core, which knows about code, the timeline, notes and agents. src/web shows the same screens in a browser, and src/bridge is what agents start. All of them keep the promises in src/shared.',
  );
  const c = theme.colors;
  const part = (
    name: string,
    x: number,
    y: number,
    tint: BoxPlan['tint'],
    what: string,
    rows: Part['rows'],
  ): Part => ({
    plan: { name, kind: 'folder', tint, x, y, w: 338, size: SIZE, rows: [what, ...rows].map(() => ({})) },
    what,
    rows,
  });
  const [LEFT, MIDDLE, RIGHT] = [34, 471, 908];
  const [TOP, LOW] = [40, 340];
  const renderer = part('src/renderer', LEFT, TOP, 'component', 'The screens', [
    ['features/', 'one per part'],
    ['workspace/', 'the frame'],
    ['ui/', 'the pieces'],
    ['styles/', 'the themes'],
  ]);
  const main = part('src/main', MIDDLE, TOP, 'function', 'The desktop', [
    ['agents/', 'starts them'],
    ['terminal/', 'real shells'],
    ['git/', 'your own Git'],
    ['debug/', 'run and pause'],
  ]);
  const core = part('src/core', RIGHT, TOP, 'hook', 'What it knows', [
    ['analysis/', 'reads code'],
    ['history/', 'the timeline'],
    ['notes/', 'the reasons'],
    ['agents/', 'conversations'],
  ]);
  const web = part('src/web', LEFT, LOW, 'file', 'The same screens', [
    'in a browser, for quick',
    'looks and for tests',
  ]);
  const bridge = part('src/bridge', MIDDLE, LOW, 'file', 'What agents start', [
    'to leave you notes and',
    'see what’s connected',
  ]);
  const around = part('Around them', RIGHT, LOW, 'file', '', [
    ['resources/', 'the sample'],
    ['packaging/', 'installers'],
    ['tests/', 'the whole app'],
  ]);
  around.plan.mono = 0;
  around.plan.rows = [{}, {}, {}];
  const all = [renderer, main, core, web, bridge, around];

  const head = measure({ size: SIZE }).head / 2;
  const bottom = (p: Part) => p.plan.y + measure(p.plan).height;
  const out = (p: Part): Point => ({ x: p.plan.x + p.plan.w, y: p.plan.y + head });
  const into = (p: Part): Point => ({ x: p.plan.x, y: p.plan.y + head });
  const center = (p: Part) => p.plan.x + p.plan.w / 2;

  sheet.add(sheet.table());
  const wire = (from: Point, to: Point, delay: number, color = c.ink3) => {
    const d = from.x === to.x ? `M${from.x} ${num(from.y)}V${num(to.y)}` : sheet.way(from, to, 0.3);
    sheet.add(sheet.wire(d, { delay, color, ms: 500 }));
    return d;
  };

  // What all of them stand on.
  const base = { x: LEFT, y: HEIGHT - 98, w: RIGHT + 338 - LEFT };
  for (const [i, p] of [web, bridge].entries())
    wire({ x: center(p), y: bottom(p) }, { x: center(p), y: base.y }, 1500 + i * 150);

  const calls = [
    { from: out(renderer), to: into(main), delay: 500 },
    { from: out(main), to: into(core), delay: 800 },
  ];
  const ways = calls.map(({ from, to, delay }) => wire(from, to, delay, c.accent));
  wire({ x: center(web), y: LOW }, { x: center(web), y: bottom(renderer) + 3 }, 1100);
  wire({ x: center(bridge), y: LOW }, { x: center(bridge), y: bottom(main) + 3 }, 1250);

  // A call goes along: from a screen to the desktop to what Blueprint knows.
  for (const [i, d] of ways.entries()) {
    const name = sheet.loop(
      '0%{stroke-dashoffset:.1;opacity:1}14%{stroke-dashoffset:-1;opacity:1}14.1%,to{stroke-dashoffset:-1;opacity:0}',
      5200,
      { delay: 2400 + i * 760 },
    );
    sheet.add(
      `<path class="${name}" opacity="0" d="${d}" fill="none" stroke="${c.boxValue}" stroke-width="9" pathLength="1" stroke-dasharray=".1 2" stroke-dashoffset=".1"/>`,
    );
  }

  for (const [i, { plan, what, rows }] of all.entries()) {
    const { head, row } = measure(plan);
    const line = (n: number) => plan.y + head + row * (n + 0.5) + SIZE * 0.2 + SMALL * 0.34;
    const left = plan.x + 17;
    let inside = sheet.box(plan) + sheet.text(what, left, line(0), { size: SMALL, weight: 660 }, c.ink);
    for (const [n, about] of rows.entries()) {
      const y = line(what ? n + 1 : n);
      if (typeof about === 'string') {
        inside += sheet.text(about, left, y, { size: SMALL, weight: 500 }, c.ink2);
        continue;
      }
      const [folder, does] = about;
      inside += sheet.text(folder, left, y, { size: SMALL - 1, weight: 520, mono: 1 }, c.ink);
      inside += sheet.text(does, plan.x + plan.w - 17, y, { size: SMALL - 1, weight: 480 }, c.ink2, 'right');
    }
    sheet.add(
      `<g class="${sheet.enter({ from: 'opacity:0;transform:translateY(12px)', ms: 350, delay: i * 90 })}">${inside}</g>`,
    );
  }

  const tall = 64;
  const middle = base.y + tall / 2;
  sheet.add(
    `<rect x="${base.x}" y="${base.y}" width="${base.w}" height="${tall}" rx="12" fill="${c.boxValue}"/>`,
    sheet.icon('folder', base.x + 16, middle - 14, 28, c.boxInk),
    sheet.text('src/shared', base.x + 52, middle + 9.5, { size: SIZE, weight: 640, mono: 1 }, c.boxInk),
    sheet.text(
      'The promises they all keep: types for every part',
      base.x + base.w - 20,
      middle + 9,
      { size: 26, weight: 580 },
      c.boxInk,
      'right',
    ),
  );
  for (const { from, to } of calls) sheet.add(sheet.pin(from, c.accent, 7), sheet.pin(to, c.accent, 7));
  const gap = (out(renderer).x + into(main).x) / 2;
  sheet.add(sheet.text('preload', gap, TOP + head - 16, { size: 24, weight: 560 }, c.ink2, 'middle'));
  for (const p of [web, bridge]) {
    const x = center(p);
    const above = p === web ? renderer : main;
    sheet.add(
      sheet.arrow({ x, y: bottom(above) + 3 }, c.ink3, 9, -90),
      sheet.arrow({ x, y: base.y - 1 }, c.ink3, 9, 90),
    );
  }
  return sheet.toString();
}
