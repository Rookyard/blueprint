/** The timeline as a street: the project is a house, and going back puts the earlier house there again. */
import type { Theme } from '../../../src/renderer/styles/themes';
import { houseAt, project } from './dots';
import { type Point, Sheet } from './kit';
import { DOT, street } from './street';
import { num, widthOf } from './type';

const [WIDTH, HEIGHT] = [1280, 600];
const GROUND = 95;

export function timeline(theme: Theme): string {
  const sheet = new Sheet(
    theme,
    WIDTH,
    HEIGHT,
    'A line of five points in time, each with a house that stands for the project. An agent adds to it, then changes too much. Going back brings the earlier house again, and going back is undone just as easily.',
  );
  const c = theme.colors;
  const [teal, violet] = [theme.agents[5], theme.agents[3]];
  const places = [128, 384, 640, 896, 1152];
  const at = (i: number) => (places[i] ?? 0) / DOT;
  const small = project('gable', 1);
  const good = project('shop', 400, { pinned: true });
  const wild = project('cinema', 9000);
  const plots = [
    houseAt(small, at(0), 1),
    houseAt(good, at(1), 1.15),
    houseAt(wild, at(2), 1.3),
    houseAt(good, at(3), 1.15),
    houseAt(wild, at(4), 1.3),
  ];
  const delays = [0, 200, 600, 1500, 2600];
  const dark = theme.sky.star !== null;
  street(
    sheet,
    theme,
    plots.map((house, i) => ({ house, delay: delays[i] ?? 0, lit: dark ? 0.5 : 0.2 })),
    GROUND,
  );

  // The way back goes over the roofs.
  const roof = (i: number): Point => ({ x: places[i] ?? 0, y: (GROUND - (plots[i]?.height ?? 0)) * DOT });
  const over = (from: Point, to: Point, top: number) =>
    `M${from.x} ${num(from.y)}C${from.x} ${top} ${from.x + 30} ${top} ${from.x + 90} ${top}H${to.x - 90}C${to.x - 30} ${top} ${to.x} ${top} ${to.x} ${num(to.y)}`;
  const jumps = [
    { from: 1, to: 3, top: 60, text: 'Go back to here', delay: 1000, lift: 40, tag: 0.5 },
    { from: 2, to: 4, top: 122, text: 'Undo that', delay: 2100, lift: 18, tag: 0.73 },
  ];
  for (const { from, to, top, text, delay, lift, tag } of jumps) {
    const [a, b] = [roof(from), roof(to)];
    a.y -= lift;
    b.y -= lift;
    const line = c.frameInk;
    sheet.add(sheet.wire(over(a, b, top), { color: line, width: 4, delay, ms: 700 }));
    const wide = widthOf(text, { size: 28, weight: 640 }) + 44;
    const middle = a.x + (b.x - a.x) * tag;
    const name = sheet.enter({ from: 'opacity:0', ms: 250, delay: delay + 250 });
    const land = sheet.enter({ from: 'opacity:0', ms: 200, delay: delay + 600 });
    sheet.add(
      `<g class="${name}"><rect x="${num(middle - wide / 2)}" y="${top - 25}" width="${num(wide)}" height="50" rx="10" fill="${c.accent}"/>${sheet.text(text, middle, top + 10, { size: 28, weight: 640 }, c.accentInk, 'middle')}</g>`,
      sheet.pin(a, line, 8),
      `<g class="${land}">${sheet.arrow({ x: b.x, y: b.y + 8 }, line, 11, 90)}</g>`,
    );
  }

  // The line itself runs along the street, in the color of whoever made each stretch.
  const y = GROUND * DOT + 34;
  const ink = theme.sky.window;
  const marks = [
    { who: 'You', what: ['open the', 'project'], color: ink },
    { who: 'An agent', what: ['adds favorites', '+38 −1'], color: dark ? teal : c.boxClass },
    { who: 'Another', what: ['rewrites a lot', '+912 −640'], color: dark ? violet : c.boxHook },
    { who: 'You', what: ['go back, and', 'nothing is lost'], color: ink },
    { who: 'You', what: ['change your', 'mind again'], color: ink },
  ];
  sheet.add(`<path d="M0 ${y}H${WIDTH}" stroke="${ink}" stroke-width="4"/>`);
  for (const [i, { who, what, color }] of marks.entries()) {
    const x = places[i] ?? 0;
    const inks = dark ? c.frameInk : c.panel;
    // The words can be read from the start. Browsers wait with the motion until the picture comes into view.
    const name = sheet.enter({ from: 'opacity:.35', ms: 250, delay: (delays[i] ?? 0) + 250 });
    sheet.add(
      `<g class="${name}"><rect x="${x - 14}" y="${y - 14}" width="28" height="28" rx="7" fill="${color}" stroke="${theme.sky.town}" stroke-width="5"/>` +
        sheet.text(who, x, y + 60, { size: 30, weight: 700 }, inks, 'middle') +
        sheet.lines(what, x, y + 98, { size: 26, weight: 540 }, inks, 'middle', 1.3) +
        '</g>',
    );
  }
  return sheet.toString();
}
