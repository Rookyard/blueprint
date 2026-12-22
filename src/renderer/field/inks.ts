/** Picks an ink from the theme that can be seen on another one. The boxes stand on eight kinds of ground. */
import type { Theme } from '../styles/themes';

const channel = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
function light(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => channel(v / 255));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}
export function contrast(a: string, b: string): number {
  const [low = 0, high = 0] = [light(a), light(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}
/** The first ink that reaches `least` on the background, or else the one that comes closest. */
export function inkOn(background: string, inks: string[], least: number): string {
  const clear = inks.find((ink) => contrast(ink, background) >= least);
  return clear ?? inks.toSorted((a, b) => contrast(b, background) - contrast(a, background))[0] ?? background;
}

/** Halfway between two inks. Where one is printed over the other in dots, this is what the eye sees. */
function between(a: string, b: string): string {
  const [x, y] = [a, b].map((hex) => Number.parseInt(hex.slice(1), 16)) as [number, number];
  const half = (shift: number) => (((x >> shift) & 255) + ((y >> shift) & 255) + 1) >> 1;
  return `#${((half(16) << 16) | (half(8) << 8) | half(0)).toString(16).padStart(6, '0')}`;
}

/** The inks for things that stand in the picture, as CSS variables. */
export function pictureInks({ sky, colors }: Theme): Record<string, string> {
  const [top = colors.frame, second = top, middle = second] = sky.bands;
  return {
    '--wire': inkOn(sky.ground, [sky.window, colors.frameInk, sky.town, colors.frame, colors.panel], 3),
    '--post': inkOn(sky.ground, [sky.town, colors.line2, colors.frameInk], 1.25),
    // The sky's own ink where small words stand, at the top and in the middle. It's cut around them,
    // so that loose dots stay out of the letters.
    '--print-high': inkOn(colors.frameInk, [between(top, second), top, second, colors.frame], 4.5),
    '--print-middle': inkOn(colors.frameInk, [between(second, middle), second, colors.frame], 4.5),
  };
}
