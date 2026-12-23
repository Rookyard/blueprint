/** How it works: what an agent does becomes files, and the files become a blueprint and a timeline. */
import {
  Binoculars,
  ClockCounterClockwise,
  FolderSimple,
  type Icon,
  Note,
  TreeStructure,
} from '@phosphor-icons/react';
import type { Theme } from '../../../src/renderer/styles/themes';
import { PRODUCT } from '../../../src/shared/product';
import { house, houseAt, project, realSky } from './dots';
import { fits, measure, type Point, Sheet } from './kit';

const [WIDTH, HEIGHT] = [1280, 660];
const HEAD = 58;

interface Card extends Point {
  w: number;
  h: number;
  name: string;
  icon: Icon;
  fill: string;
}

export function how(theme: Theme): string {
  const sheet = new Sheet(
    theme,
    WIDTH,
    HEIGHT,
    `How it works. You and your agents write code into your project and leave notes about why. ${PRODUCT.name} reads the project and draws it as boxes and wires with the notes on them. The timeline keeps every change, and can bring any of them back.`,
  );
  const c = theme.colors;
  const teal = theme.agents[5];
  const cards = {
    agent: { x: 40, y: 142, w: 316, h: 376, name: 'Your agents', icon: Binoculars, fill: c.boxComponent },
    notes: { x: 454, y: 40, w: 350, h: 266, name: 'Notes', icon: Note, fill: c.boxValue },
    project: { x: 454, y: 354, w: 350, h: 266, name: 'Your project', icon: FolderSimple, fill: c.boxFile },
    blueprint: { x: 902, y: 40, w: 338, h: 266, name: 'Blueprint', icon: TreeStructure, fill: c.boxFunction },
    timeline: {
      x: 902,
      y: 354,
      w: 338,
      h: 266,
      name: 'Timeline',
      icon: ClockCounterClockwise,
      fill: c.boxHook,
    },
  } satisfies Record<string, Card>;
  sheet.add(sheet.table());

  // Wires first, so they end under the cards.
  const out = (card: Card, down = HEAD / 2): Point => ({ x: card.x + card.w, y: card.y + down });
  const into = (card: Card, down = HEAD / 2): Point => ({ x: card.x, y: card.y + down });
  const { agent, notes, project: files, blueprint, timeline } = cards;
  const wires = [
    { from: out(agent, 150), to: into(files), color: teal, delay: 300 },
    { from: out(agent, 110), to: into(notes), color: teal, delay: 700 },
    { from: out(files), to: into(blueprint, 150), color: c.ink3, delay: 1200 },
    { from: out(files, 110), to: into(timeline, 110), color: c.ink3, delay: 1400 },
    { from: out(notes), to: into(blueprint), color: c.ink3, delay: 1700 },
  ];
  for (const [i, { from, to, color, delay }] of wires.entries()) {
    const d = sheet.way(from, to, 0.55);
    sheet.add(sheet.wire(d, { color, width: 4, delay, ms: 700 }));
    // First what the agent did goes out, then what comes of it.
    const name = sheet.loop(
      `0%{stroke-dashoffset:.12;opacity:1}18%{stroke-dashoffset:-1;opacity:1}18.1%,to{stroke-dashoffset:-1;opacity:0}`,
      7000,
      { delay: 3200 + (i < 2 ? 0 : 1250) },
    );
    sheet.add(
      `<path class="${name}" opacity="0" d="${d}" fill="none" stroke="${c.accent}" stroke-width="10" pathLength="1" stroke-dasharray=".1 2" stroke-dashoffset=".12"/>`,
    );
  }
  // And back again.
  const back = { from: into(timeline, 235), to: out(files, 235) };
  sheet.add(
    sheet.wire(`M${back.from.x} ${back.from.y}H${back.to.x + 14}`, {
      color: c.accent,
      width: 4,
      delay: 2100,
      ms: 500,
    }),
  );

  for (const card of Object.values(cards)) sheet.add(frame(sheet, card));
  sheet.add(
    sheet.pin(back.from, c.accent, 8),
    sheet.arrow({ x: back.to.x + 2, y: back.to.y }, c.accent, 11, 180),
  );

  // The agent is the crane in the town.
  const view = { x: agent.x, y: agent.y + HEAD, w: agent.w, h: 208, dot: 4 };
  const [across, down] = [view.w / view.dot, view.h / view.dot];
  const sky = realSky(theme, across, down, 0.9);
  const site = houseAt(project('flat', 40, { today: true }), across / 2 - 2, 1.1);
  const lit = theme.sky.star ? 0.5 : 0.2;
  sheet.define(
    `<clipPath id="view"><rect x="${view.x + 2}" y="${view.y}" width="${view.w - 4}" height="${view.h}"/></clipPath>`,
  );
  sheet.add(
    `<g clip-path="url(#view)"><g transform="translate(${view.x} ${view.y}) scale(${view.dot})" fill="none">${sky.bands}${sky.hills}${house(site, across, sky.ground, sky.inks, lit)}${sky.grass}</g></g>`,
    sheet.lines(
      ['write the code', 'and say why'],
      agent.x + 24,
      agent.y + HEAD + view.h + 48,
      { size: 28, weight: 560 },
      c.ink,
    ),
  );

  // Notes sound like someone wrote them.
  sheet.add(
    sheet.lines(
      ['“Keeps only the id, so', 'your favorite follows', 'when the tea changes.”'],
      notes.x + 24,
      notes.y + HEAD + 46,
      { size: 26, weight: 500, casl: 1 },
      c.ink,
      'left',
      1.32,
    ),
    square(notes.x + 24, notes.y + HEAD + 154, teal),
    sheet.text('on favoriteTea', notes.x + 54, notes.y + HEAD + 172, { size: 24, weight: 480 }, c.ink2),
  );

  // Files, with the bar that says who changed them.
  for (const [i, [name, mark]] of (
    [
      ['App.tsx', '~'],
      ['favorite.ts', '+'],
      ['store.ts', ''],
    ] as const
  ).entries()) {
    const y = files.y + HEAD + 24 + i * 44;
    if (mark) sheet.add(`<rect x="${files.x + 20}" y="${y}" width="6" height="30" rx="2" fill="${teal}"/>`);
    sheet.add(sheet.icon('file', files.x + 38, y + 2, 26, c.ink2));
    sheet.add(sheet.text(name, files.x + 74, y + 24, { size: 25, weight: 500, mono: 1 }, c.ink));
    if (mark)
      sheet.add(
        sheet.text(
          mark,
          files.x + files.w - 26,
          y + 24,
          { size: 28, weight: 700, mono: 1 },
          mark === '+' ? c.added : c.changed,
          'right',
        ),
      );
  }
  sheet.add(
    sheet.text('stays on your computer', files.x + 24, files.y + 238, { size: 24, weight: 480 }, c.ink2),
  );

  // A blueprint in small, with the new box in it.
  const small = 24;
  const app = {
    x: blueprint.x + 22,
    y: blueprint.y + HEAD + 74,
    w: fits('App', small),
    name: 'App',
    kind: 'component' as const,
    short: true,
  };
  const tea = {
    x: blueprint.x + 156,
    y: blueprint.y + HEAD + 26,
    w: fits('favorite', 22),
    name: 'favorite',
    kind: 'function' as const,
    short: true,
    size: 22,
  };
  const store = {
    x: blueprint.x + 180,
    y: blueprint.y + HEAD + 128,
    w: fits('store', small),
    name: 'store',
    kind: 'value' as const,
    short: true,
  };
  const head = measure({ short: true }).head / 2;
  sheet.add(
    sheet.wire(sheet.way({ x: app.x + app.w, y: app.y + head }, { x: tea.x, y: tea.y + 19 }), {
      delay: 2300,
      ms: 500,
    }),
    sheet.wire(sheet.way({ x: app.x + app.w, y: app.y + head }, { x: store.x, y: store.y + head }), {}),
    sheet.box(app),
    sheet.box(store),
    `<g class="${sheet.enter({ from: 'opacity:0;transform:translateY(12px)', ms: 420, delay: 2000 })}"><rect x="${tea.x - 5}" y="${tea.y - 5}" width="${tea.w + 10}" height="${22 * 1.75 + 10}" rx="13" fill="none" stroke="${teal}" stroke-width="4"/>${sheet.box(tea)}</g>`,
  );

  // Points on a line, each with the color of whoever made it.
  const left = timeline.x + 38;
  const top = timeline.y + HEAD + 34;
  sheet.add(`<path d="M${left} ${top}V${top + 96}" stroke="${c.line2}" stroke-width="4"/>`);
  for (const [i, [who, when, color]] of (
    [
      ['Agent', '1:48', teal],
      ['You', '1:32', c.ink3],
      ['Agent', '1:15', theme.agents[3]],
    ] as const
  ).entries()) {
    const y = top + i * 48;
    sheet.add(
      `<rect x="${left - 10}" y="${y - 10}" width="20" height="20" rx="5" fill="${color}" stroke="${c.panel}" stroke-width="3"/>`,
      sheet.text(who, left + 28, y + 9, { size: 26, weight: 560 }, c.ink),
      sheet.text(when, timeline.x + timeline.w - 26, y + 9, { size: 24, weight: 480 }, c.ink2, 'right'),
    );
  }
  sheet.add(
    sheet.text(
      'go back to any of them',
      timeline.x + 28,
      timeline.y + 243,
      { size: 25, weight: 560 },
      c.accentText,
    ),
    ...wires.flatMap(({ from, to, color }) => [sheet.pin(from, color, 8), sheet.pin(to, color, 8)]),
  );
  return sheet.toString();
}

const square = (x: number, y: number, fill: string) =>
  `<rect x="${x}" y="${y}" width="18" height="18" rx="4" fill="${fill}"/>`;

function frame(sheet: Sheet, { x, y, w, h, name, icon, fill }: Card): string {
  const c = sheet.colors;
  const r = 12;
  return (
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c.panel}"/>` +
    `<path d="M${x} ${y + HEAD}v${r - HEAD}a${r} ${r} 0 0 1 ${r}-${r}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${HEAD - r}z" fill="${fill}"/>` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="none" stroke="${c.line2}" stroke-width="2"/>` +
    sheet.icon(icon, x + 18, y + 14, 30, c.boxInk) +
    sheet.text(name, x + 60, y + 39, { size: 30, weight: 680 }, c.boxInk)
  );
}
