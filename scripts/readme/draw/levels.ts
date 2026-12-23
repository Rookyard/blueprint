/** From the whole project down to the steps of one function: each sheet is a closer look at one box. */
import type { Theme } from '../../../src/renderer/styles/themes';
import { type BoxPlan, fits, measure, type Point, Sheet } from './kit';
import { num } from './type';

const [WIDTH, HEIGHT] = [1280, 600];
const TOP = 96;

export function levels(theme: Theme): string {
  const sheet = new Sheet(
    theme,
    WIDTH,
    HEIGHT,
    'Four sheets, each a closer look at one box of the sheet before: the whole project, one part of it, one function with what it uses, and the steps inside that function.',
  );
  const c = theme.colors;
  const sheets = [
    { x: 26, w: 262, title: 'The project' },
    { x: 338, w: 262, title: 'One part of it' },
    { x: 650, w: 262, title: 'One function' },
    { x: 962, w: 292, title: 'Its steps' },
  ];
  const [project, part, one, steps] = sheets as [Room, Room, Room, Room];
  sheet.add(sheet.table(TOP));

  const at = (
    room: Room,
    name: string,
    kind: BoxPlan['kind'],
    x: number,
    y: number,
    more: Partial<BoxPlan> = {},
  ): BoxPlan => ({
    name,
    kind,
    x: room.x + x,
    y,
    w: fits(name, 24, more.mono ?? 1),
    short: true,
    ...more,
  });
  const area = { mono: 0 as const };
  const app = at(project, 'App', 'area', 22, 176, { ...area, tint: 'component' });
  const shelf = at(project, 'Screens', 'area', 88, 268, { ...area, tint: 'component' });
  const library = at(project, 'Library', 'area', 100, 392, { ...area, tint: 'function' });

  const file = at(part, 'favorite.ts', 'file', 20, 172, {
    tint: 'function',
    short: false,
    w: 222,
    rows: [{ text: 'KEY' }, { text: 'favoriteTea' }, { text: 'saveFavorite' }],
  });
  const store = at(part, 'store.ts', 'file', 40, 384, {
    tint: 'function',
    short: false,
    w: 202,
    rows: [{ text: 'readStore' }],
  });

  const button = at(one, 'TeaShelf', 'component', 18, 172);
  const tea = at(one, 'favoriteTea', 'function', 26, 290, { w: 216 });
  const read = at(one, 'readStore', 'function', 58, 408);

  // Looking closer: from the edges of a box to the edges of the next sheet.
  const looks: Array<[BoxPlan, Room, { x: number; y: number; h: number }]> = [
    [library, part, { x: 6.5, y: library.y - 5, h: measure(library).height + 10 }],
    [file, one, { x: -3.5, y: file.y + measure(file).head + measure(file).row + 5, h: measure(file).row }],
    [tea, steps, { x: 6.5, y: tea.y - 5, h: measure(tea).height + 10 }],
  ];
  const bottom = HEIGHT - 40;
  const closer = (i: number) => {
    const look = looks[i];
    if (!look) return '';
    const [box, room, from] = look;
    const x = box.x + box.w + from.x;
    const name = sheet.enter({ from: 'opacity:0;transform:scaleX(.02)', ms: 500, delay: 500 + i * 1100 });
    return `<g class="${name}" style="transform-origin:${num(x)}px 0"><path d="M${num(x)} ${num(from.y + 9)}L${room.x} ${TOP}V${bottom}L${num(x)} ${num(from.y + from.h - 9)}z" fill="${c.accentSoft}"/><path d="M${num(x)} ${num(from.y + 9)}L${room.x} ${TOP}M${num(x)} ${num(from.y + from.h - 9)}L${room.x} ${bottom}" stroke="${c.accent}" stroke-width="2.5" stroke-dasharray="9 7" fill="none"/></g>`;
  };
  for (const [i, room] of sheets.entries()) {
    const paper =
      `<rect x="${room.x}" y="${TOP}" width="${room.w}" height="${bottom - TOP}" rx="12" fill="${c.panel}" stroke="${i ? c.accent : c.line2}" stroke-width="${i ? 2.5 : 2}"/>` +
      sheet.text(room.title, room.x + 4, 72, { size: 30, weight: 680 }, c.ink);
    const name = i
      ? ` class="${sheet.enter({ from: 'opacity:0', ms: 350, delay: 700 + (i - 1) * 1100 })}"`
      : '';
    const inside: string[] = [];
    const wire = (from: BoxPlan, to: BoxPlan, row = 0, target = 0) => {
      const size = measure(from);
      const y = row ? from.y + size.head + size.row * (row - 0.5) + 5 : from.y + size.head / 2;
      const down: Point = { x: from.x + 30, y: from.y + size.height };
      const end: Point = { x: to.x, y: to.y + measure(to).head / 2 + target };
      // Straight down out of a box, and then into the side of the next.
      inside.push(
        row
          ? sheet.wire(`M${from.x + from.w} ${num(y)}h12q8 0 8 8V${num(end.y - 34)}`)
          : sheet.wire(
              `M${num(down.x)} ${num(down.y)}C${num(down.x)} ${num(end.y)} ${num(down.x)} ${num(end.y)} ${num(end.x)} ${num(end.y)}`,
            ),
      );
    };
    if (i === 0) {
      wire(app, shelf);
      wire(app, library);
      inside.push(sheet.box(app), sheet.box(shelf), sheet.box(library), ring(sheet, library));
    } else if (i === 1) {
      const y = file.y + measure(file).height;
      inside.push(sheet.wire(`M${file.x + 40} ${num(y)}V${store.y}`));
      const size = measure(file);
      inside.push(
        sheet.box(file),
        sheet.box(store),
        `<rect x="${file.x + 5}" y="${num(file.y + size.head + size.row + 5)}" width="${file.w - 10}" height="${num(size.row)}" rx="7" fill="none" stroke="${c.accent}" stroke-width="3.5"/>`,
      );
    } else if (i === 2) {
      const middle = (box: BoxPlan) => box.x + 92;
      inside.push(
        sheet.wire(`M${middle(tea)} ${num(button.y + 42)}V${tea.y}`),
        sheet.wire(`M${middle(tea)} ${num(tea.y + 42)}V${read.y}`),
        sheet.arrow({ x: middle(tea), y: tea.y - 7 }, c.ink3, 8, 90),
        sheet.arrow({ x: middle(tea), y: read.y - 1 }, c.ink3, 8, 90),
        sheet.box(button),
        sheet.box(tea),
        sheet.box(read),
        ring(sheet, tea),
      );
    } else {
      const left = room.x + 38;
      const list: Array<[BoxPlan['kind'], string, string?]> = [
        ['function', 'Read the id'],
        ['hook', 'Find the tea', 'with that id'],
        ['value', 'Give it back', 'or nothing'],
      ];
      const from = 172;
      inside.push(`<path d="M${left + 5} ${from}V${from + 316}" stroke="${c.line2}" stroke-width="4"/>`);
      for (const [n, [kind, what, more]] of list.entries()) {
        const y = from + 6 + n * 118;
        inside.push(
          `<rect x="${left - 14}" y="${y}" width="38" height="38" rx="8" fill="${sheet.tint(kind)}"/>`,
          sheet.text(String(n + 1), left + 5, y + 28, { size: 25, weight: 700, mono: 1 }, c.boxInk, 'middle'),
          sheet.text(what, left + 42, y + 29, { size: 27, weight: 620 }, c.ink),
          more ? sheet.text(more, left + 42, y + 63, { size: 24, weight: 480 }, c.ink2) : '',
        );
      }
    }
    sheet.add(`<g${name}>${paper}${inside.join('')}</g>`, closer(i));
  }
  return sheet.toString();
}
interface Room {
  x: number;
  w: number;
  title: string;
}
const ring = (sheet: Sheet, box: BoxPlan) =>
  `<rect x="${num(box.x - 5)}" y="${num(box.y - 5)}" width="${num(box.w + 10)}" height="${num(measure(box).height + 10)}" rx="14" fill="none" stroke="${sheet.colors.accent}" stroke-width="3.5"/>`;
