import { describe, expect, it } from 'vitest';
import { type Theme, themes } from '../../styles/themes';
import { terminalTheme } from './colors';

const light = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

/** A theme whose boxes are filled with pale colors nobody could read as text. */
const pale: Theme = {
  ...themes.sunrise,
  name: 'pale boxes',
  colors: {
    ...themes.sunrise.colors,
    boxFunction: '#8db7ea',
    boxComponent: '#ff978c',
    boxHook: '#cda8ec',
    boxClass: '#86cda4',
  },
};

describe.each([...Object.values(themes), pale])('terminal colors in $name', (theme) => {
  const colors = terminalTheme(theme);
  const names = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'] as const;

  it('has six different colors people can read', () => {
    expect(new Set(names.map((n) => colors[n])).size).toBe(6);
    for (const name of names) {
      expect(contrast(colors[name], colors.background), name).toBeGreaterThanOrEqual(4.5);
      const bright = `bright${name.charAt(0).toUpperCase()}${name.slice(1)}` as 'brightRed';
      expect(contrast(colors[bright], colors.background), bright).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(colors.brightBlack, colors.background)).toBeGreaterThanOrEqual(4.5);
  });
  it('never passes a gray off as a color', () => {
    for (const name of names) {
      const parts = [1, 3, 5].map((i) => Number.parseInt(colors[name].slice(i, i + 2), 16));
      expect(Math.max(...parts) - Math.min(...parts), name).toBeGreaterThan(45);
    }
  });
  it('is made of plain hex, which the search marks need', () => {
    for (const value of Object.values(colors)) expect(value).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
