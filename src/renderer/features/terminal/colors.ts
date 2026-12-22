/** Sixteen terminal colors for any theme, picked from the inks the theme already has. */
import type { ITheme } from '@xterm/xterm';
import type { Theme } from '../../styles/themes';

type Rgb = [number, number, number];
const channels = (hex: string): Rgb => {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const toHex = (rgb: number[]) =>
  `#${rgb
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const mix = (a: string, b: string, share: number) => {
  const to = channels(b);
  return toHex(channels(a).map((v, i) => v + ((to[i] ?? v) - v) * share));
};
const linear = (hex: string) =>
  channels(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
function contrast(a: string, b: string): number {
  const [dim = 0, lit = 0] = [a, b]
    .map((hex) => {
      const [r, g, blue] = linear(hex);
      return 0.2126 * r + 0.7152 * g + 0.0722 * blue + 0.05;
    })
    .sort((x, y) => x - y);
  return lit / dim;
}
/** Hue in degrees and how colorful it is, in OKLab, where equal steps look equal. */
function hueOf(hex: string): { hue: number; strength: number } {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { hue: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, strength: Math.hypot(x, y) };
}
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/** What programs mean when they ask for "blue", as a direction on the color wheel. */
const HUES = { blue: 255, magenta: 335, cyan: 205 } as const;

export function terminalTheme(theme: Theme): Required<Omit<ITheme, 'extendedAnsi' | 'selectionForeground'>> {
  const c = theme.colors;
  const { keyword, string, number, function: called, type, tag } = theme.code;
  // Some of these fill boxes and are too pale to read as text. Those get as much of the text color as
  // they need, and are only picked when nothing better points the same way.
  const readable = (ink: string) => {
    let share = 0;
    while (contrast(mix(ink, c.ink, share), c.panel) < 4.6 && share < 1) share += 0.05;
    return { ink: mix(ink, c.ink, share), hue: hueOf(ink).hue, share };
  };
  const inks = [
    ...theme.agents,
    ...[keyword, string, number, called, type, tag],
    c.boxFunction,
    c.boxComponent,
    c.boxHook,
    c.boxClass,
  ]
    .filter((ink) => hueOf(ink).strength > 0.06)
    .map(readable);
  const red = readable(c.removed).ink;
  const green = readable(c.added).ink;
  const yellow = readable(c.changed).ink;
  const taken = new Set([red, green, yellow]);
  const nearest = (hue: number) => {
    const off = (one: (typeof inks)[number]) => apart(one.hue, hue) + one.share * 90;
    const free = inks.filter((one) => !taken.has(one.ink));
    const best = (free.length > 0 ? free : inks).reduce((a, b) => (off(b) < off(a) ? b : a));
    taken.add(best.ink);
    return best.ink;
  };
  const basic = {
    red,
    green,
    yellow,
    blue: nearest(HUES.blue),
    magenta: nearest(HUES.magenta),
    cyan: nearest(HUES.cyan),
  };
  // Bright means "more": towards the text color, so it stands out on light and dark panels alike.
  const bright = (ink: string) => mix(ink, c.ink, 0.25);
  return {
    background: c.panel,
    foreground: c.ink,
    cursor: c.accentText,
    cursorAccent: c.panel,
    selectionBackground: theme.code.selection,
    selectionInactiveBackground: c.panel3,
    scrollbarSliderBackground: c.line2,
    scrollbarSliderHoverBackground: c.ink3,
    scrollbarSliderActiveBackground: c.ink3,
    overviewRulerBorder: c.panel,
    black: theme.dark ? c.panel3 : c.ink,
    white: theme.dark ? c.ink2 : c.panel3,
    brightBlack: readable(c.ink3).ink,
    brightWhite: theme.dark ? c.ink : c.panel,
    ...basic,
    brightRed: bright(basic.red),
    brightGreen: bright(basic.green),
    brightYellow: bright(basic.yellow),
    brightBlue: bright(basic.blue),
    brightMagenta: bright(basic.magenta),
    brightCyan: bright(basic.cyan),
  };
}
