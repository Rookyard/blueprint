/** The way of a contribution: an empty lot becomes a house, and the house joins the town's wire. */
import type { Theme } from '../../../src/renderer/styles/themes';
import { houseAt, project } from './dots';
import { Sheet } from './kit';
import { DOT, street } from './street';

const [WIDTH, HEIGHT] = [1280, 560];
const GROUND = 80;

export function change(theme: Theme): string {
  const sheet = new Sheet(
    theme,
    WIDTH,
    HEIGHT,
    'Five steps from an idea to a change that is part of Blueprint: say it in an issue, build it on a branch, look at it and test it, open a pull request, and merged. An empty lot becomes a house that joins the wire of the town.',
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
    houseAt({ ...own, files: 900 }, at(3), 1.25),
    houseAt({ ...own, files: 900, pinned: true }, at(4), 1.25),
  ];
  const lit = dark ? [0.4, 0, 0.35, 0.6, 1] : [0.2, 0, 0.2, 0.5, 1];
  street(
    sheet,
    theme,
    plots.map((house, i) => ({ house, delay: 100 + i * 450, lit: lit[i] })),
    GROUND,
    [],
  );
  const steps: Array<[string, string[]]> = [
    ['An idea', ['say it in', 'an issue']],
    ['Build it', ['on a branch', 'of your own']],
    ['Look at it', ['by day and night,', 'with its tests']],
    ['Show it', ['in one small', 'pull request']],
    ['It’s in', ['and part of', 'the town']],
  ];
  const ink = dark ? c.frameInk : c.panel;
  const y = GROUND * DOT + 34;
  sheet.add(`<path d="M${places[0]} ${y}H${places[4]}" stroke="${theme.sky.window}" stroke-width="4"/>`);
  for (const [i, [name, what]] of steps.entries()) {
    const x = places[i] ?? 0;
    const last = i === steps.length - 1;
    sheet.add(
      `<circle cx="${x}" cy="${y}" r="21" fill="${last ? theme.sky.sun : theme.sky.window}" stroke="${theme.sky.town}" stroke-width="5"/>`,
      sheet.text(String(i + 1), x, y + 10, { size: 28, weight: 760 }, dark ? theme.sky.town : theme.sky.town, 'middle'),
      sheet.text(name, x, y + 70, { size: 32, weight: 700 }, ink, 'middle'),
      sheet.lines(what, x, y + 108, { size: 26, weight: 540 }, ink, 'middle', 1.3),
    );
  }
  return sheet.toString();
}
