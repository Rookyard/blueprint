/** A strip of the town for the pictures that tell something in houses. */
import type { Building } from '../../../src/renderer/field/town';
import type { Theme } from '../../../src/renderer/styles/themes';
import { house, reach, realSky } from './dots';
import { corners } from './hero';
import type { Sheet } from './kit';

export const DOT = 4;

export interface Stop {
  house: Building;
  /** When it comes up. */
  delay: number;
  lit?: number;
  /** It stands on wheels: this many dots above the street. */
  wheels?: number;
  /** Comes in its own way: the class that moves it. */
  rolls?: string;
}

/** The sky with houses in it, and grass that goes on to the bottom of the sheet. */
export function street(
  sheet: Sheet,
  theme: Theme,
  stops: Stop[],
  ground: number,
  { behind = '', before = '' }: { behind?: string; before?: string } = {},
) {
  const [across, down] = [sheet.width / DOT, sheet.height / DOT];
  const sky = realSky(theme, across, down, ground / down, [], 70);
  const dark = theme.sky.star !== null;
  const parts = [sky.bands, sky.hills];
  parts.push(behind);
  for (const { house: b, delay, lit = dark ? 0.42 : 0.14, wheels = 0, rolls } of stops) {
    const up = reach(b) + 6;
    const name =
      rolls ??
      sheet.enter({
        from: `transform:translateY(${up}px)`,
        ms: 600,
        delay,
        ease: `steps(${Math.min(24, up)})`,
      });
    parts.push(`<g class="${name}">${house(b, across, sky.ground - wheels, sky.inks, lit, 1)}</g>`);
  }
  parts.push(before, sky.grass);
  sheet.define(`<clipPath id="edge"><path d="${corners(sheet.width, sheet.height, DOT)}"/></clipPath>`);
  sheet.add(`<g clip-path="url(#edge)"><g fill="none" transform="scale(${DOT})">${parts.join('')}</g></g>`);
  return sky;
}
