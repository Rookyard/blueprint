/** The way of a contribution: an empty lot becomes a house, the house rides into town and joins the wire. */
import { ink } from '../../../src/renderer/field/dots';
import { moonStamp, skyInks, sunStamp } from '../../../src/renderer/field/sky';
import { type Theme, themes } from '../../../src/renderer/styles/themes';
import { PRODUCT } from '../../../src/shared/product';
import { blank, drawn, houseAt, project, strokes } from './dots';
import { Sheet } from './kit';
import { DOT, street } from './street';

const [WIDTH, HEIGHT] = [1280, 528];
const GROUND = 76;
const [ACROSS, WHEELS] = [WIDTH / DOT, 5];

export function change(theme: Theme): string {
  const sheet = new Sheet(
    theme,
    WIDTH,
    HEIGHT,
    `Five steps from an idea to a change that is part of ${PRODUCT.name}: say it in an issue, build it on a branch, look at it and test it, open a pull request, and merged. An empty lot becomes a house, and a truck brings the house to the town.`,
  );
  const c = theme.colors;
  const dark = theme.sky.star !== null;
  const places = [128, 384, 640, 896, 1152];
  const at = (i: number) => (places[i] ?? 0) / DOT;
  const own = project('gable', 900);
  const lot = { id: 'idea', name: '', files: 0, lot: 'free' as const };
  const plots = [
    houseAt(lot, at(0), 1),
    houseAt({ ...own, files: 6, today: true }, at(1), 1.25),
    houseAt({ ...own, files: 900 }, at(2), 1.25),
    houseAt({ ...own, files: 900 }, at(3) - 4, 1.25),
    houseAt({ ...own, files: 900, pinned: true }, at(4), 1.25),
  ];
  const lit = dark ? [0.4, 0, 0.35, 0.6, 1] : [0.2, 0, 0.2, 0.5, 1];
  const town = ink(theme.sky.town);
  const light = ink(theme.sky.window);

  // Half a sun and half a moon: a look at it by day and by night.
  const r = 9;
  const [sun, moon] = [sunStamp(r, skyInks(themes.day.sky)), moonStamp(r, skyInks(themes.night.sky), 0.5)];
  const half = strokes(
    (x, y) => (x === r ? 0 : ((x < r ? sun : moon).data[y * sun.width + x] ?? 0)),
    sun.width,
    sun.height,
  );
  const above = { x: at(2) - r, y: GROUND - (plots[2]?.height ?? 0) - 2 * r - 15 };
  const shines = sheet.enter({ from: 'opacity:0;transform:translateY(16px)', ms: 700, delay: 1500 });

  // The wire of the town goes by behind the last house.
  const poles = blank(ACROSS, GROUND + 1);
  const spots = [266, 310, 354];
  for (const x of spots) {
    poles.rect(x, GROUND - 27, 1, 27, town);
    poles.rect(x - 2, GROUND - 25, 5, 1, town);
  }
  for (const [i, x] of spots.entries())
    for (let n = 0; n < 44 && i < 2; n++) {
      const t = n / 44;
      if (x + n < ACROSS) poles.set(x + n, Math.round(GROUND - 25 + 24 * t * (1 - t)), town);
    }

  // The house goes to town on a truck.
  const truck = blank(ACROSS, GROUND + 1);
  const load = plots[3];
  const [left, right] = load ? [load.x - 3, load.x + load.width + 4] : [0, 0];
  const cab = right + 3;
  truck.rect(left, GROUND - WHEELS, right - left, 2, town);
  truck.rect(right, GROUND - 4, 4, 1, town);
  truck.rect(cab, GROUND - 13, 7, 11, town);
  truck.rect(cab + 7, GROUND - 7, 4, 5, town);
  truck.rect(cab + 3, GROUND - 11, 3, 3, light);
  truck.rect(cab + 10, GROUND - 5, 1, 1, light);
  for (const x of [left + 2, left + 6, right - 5, cab + 1, cab + 7]) {
    truck.rect(x, GROUND - 3, 3, 3, town);
    truck.rect(x + 1, GROUND - 2, 1, 1, ink(theme.sky.ground));
  }
  const rolls = sheet.enter({
    from: 'transform:translateX(-26px)',
    ms: 1500,
    delay: 1900,
    ease: 'steps(26)',
  });

  street(
    sheet,
    theme,
    plots.map((house, i) => ({
      house,
      delay: 100 + i * 450,
      lit: lit[i],
      ...(i === 3 && { wheels: WHEELS, rolls }),
    })),
    GROUND,
    {
      behind: `${drawn(poles)}<g class="${shines}"><g transform="translate(${above.x} ${above.y})">${half}</g></g>`,
      before: `<g class="${rolls}">${drawn(truck)}</g>`,
    },
  );
  const steps: Array<[string, string[]]> = [
    ['An idea', ['say it in', 'an issue']],
    ['Build it', ['on a branch', 'of your own']],
    ['Look at it', ['by day and night,', 'with its tests']],
    ['Show it', ['in one small', 'pull request']],
    ['It’s in', ['and part of', 'the town']],
  ];
  const words = dark ? c.frameInk : c.panel;
  const y = GROUND * DOT + 34;
  sheet.add(`<path d="M${places[0]} ${y}H${places[4]}" stroke="${theme.sky.window}" stroke-width="4"/>`);
  for (const [i, [name, what]] of steps.entries()) {
    const x = places[i] ?? 0;
    const last = i === steps.length - 1;
    sheet.add(
      `<circle cx="${x}" cy="${y}" r="21" fill="${last ? theme.sky.sun : theme.sky.window}" stroke="${theme.sky.town}" stroke-width="5"/>`,
      sheet.text(String(i + 1), x, y + 10, { size: 28, weight: 760 }, theme.sky.town, 'middle'),
      sheet.text(name, x, y + 70, { size: 32, weight: 700 }, words, 'middle'),
      sheet.lines(what, x, y + 108, { size: 26, weight: 540 }, words, 'middle', 1.3),
    );
  }
  return sheet.toString();
}
