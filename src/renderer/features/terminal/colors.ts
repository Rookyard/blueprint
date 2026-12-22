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
/** Hue in degrees and how colorful it is, in OKLab, where equal steps look equal. */
function hueOf(hex: string): { hue: number; strength: number } {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.4457846077 * m - 0.7663940468 * s;
  return { hue: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, strength: Math.hypot(x, y) };
}
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/** What programs mean when they ask for "blue", as a direction on the color wheel. */
const HUES = { blue: 255, magenta: 330, cyan: 205 } as const;

export function terminalTheme(theme: Theme): Required<Omit<ITheme, 'extendedAnsi' | 'selectionForeground'>> {
  const c = theme.colors;
  const { selection: _selection, activeLine: _activeLine, match: _match, ...codeInks } = theme.code;
  const inks = [
    ...theme.agents,
    ...Object.values(codeInks),
    c.boxFunction,
    c.boxComponent,
    c.boxHook,
    c.boxClass,
  ].filter((ink) => hueOf(ink).strength > 0.035);
  const taken = new Set<string>([c.removed, c.added, c.changed]);
  const nearest = (hue: number) => {
    const free = inks.filter((ink) => !taken.has(ink));
    const best = (free.length > 0 ? free : inks).reduce((a, b) =>
      apart(hueOf(b).hue, hue) < apart(hueOf(a).hue, hue) ? b : a,
    );
    taken.add(best);
    return best;
  };
  const basic = {
    red: c.removed,
    green: c.added,
    yellow: c.changed,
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
    brightBlack: c.ink3,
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
