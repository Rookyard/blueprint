/** A strip of the town for the pictures that tell something in houses. */
import type { Building } from '../../../src/renderer/field/town';
import type { Theme } from '../../../src/renderer/styles/themes';
import { house, reach, realSky } from './dots';
import { corners } from './hero';
import type { Sheet } from './kit';

export const DOT = 4;

export interface Stop {
  house: Building;
  /** When it comes up, and whether it stands in the wire. */
  delay: number;
  wired?: boolean;
  lit?: number;
}

/** The sky with houses in it, and grass that goes on to the bottom of the sheet. */
export function street(sheet: Sheet, theme: Theme, stops: Stop[], ground: number, wires: Building[]) {
  const [across, down] = [sheet.width / DOT, sheet.height / DOT];
  const sky = realSky(theme, across, down, ground / down);
  const dark = theme.sky.star !== null;
  const parts = [sky.bands, sky.hills];
  const wire = sky.wire(wires);
  parts.push(wire);
  for (const { house: b, delay, lit = dark ? 0.42 : 0.14 } of stops) {
    const up = reach(b) + 6;
    const name = sheet.enter({
      from: `transform:translateY(${up}px)`,
      ms: 600,
      delay,
      ease: `steps(${Math.min(24, up)})`,
    });
    parts.push(`<g class="${name}">${house(b, across, sky.ground, sky.inks, lit, 1)}</g>`);
  }
  parts.push(sky.grass);
  sheet.define(`<clipPath id="edge"><path d="${corners(sheet.width, sheet.height, DOT)}"/></clipPath>`);
  sheet.add(`<g clip-path="url(#edge)"><g fill="none" transform="scale(${DOT})">${parts.join('')}</g></g>`);
  return sky;
}
