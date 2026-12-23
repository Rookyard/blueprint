import { describe, expect, it } from 'vitest';
import { AGENT_COLORS } from '../../core/agents/service';
import { THEME_IDS } from '../../shared';
import { ALL_EYES, contrast, difference } from './color';
import { type Theme, themes, themeVariables, windowsContrast } from './themes';

type Pair = [name: string, text: string, background: string];

function textPairs({ colors: c, code }: Theme): Pair[] {
  const pairs: Pair[] = [];
  const on = (names: string[], backgrounds: string[]) => {
    for (const name of names) {
      for (const background of backgrounds) {
        pairs.push([`${name} on ${background}`, c[name as 'ink'], c[background as 'panel']]);
      }
    }
  };
  on(['ink', 'ink2', 'ink3'], ['panel', 'panel2']);
  on(['ink', 'ink2'], ['panel3', 'accentSoft']);
  on(['frameInk', 'frameInk2'], ['frame', 'frameHover', 'frameActive']);
  on(['accentInk'], ['accent', 'accentHover']);
  on(['accentText'], ['panel', 'panel2', 'accentSoft']);
  on(['boxInk'], ['boxFunction', 'boxComponent', 'boxHook', 'boxClass', 'boxValue', 'boxFile']);
  for (const tone of ['added', 'changed', 'removed']) on([tone], [`${tone}Soft`, 'panel']);
  on(['ink', 'ink2'], ['addedSoft', 'changedSoft', 'removedSoft']);
  const { selection, activeLine, match, ...inks } = code;
  for (const [name, color] of Object.entries(inks)) {
    pairs.push([`code ${name} on panel`, color, c.panel]);
    pairs.push([`code ${name} on activeLine`, color, activeLine]);
  }
  pairs.push(['ink on selection', c.ink, selection], ['ink on match', c.ink, match]);
  return pairs;
}

describe.each(THEME_IDS)('%s', (id) => {
  const theme = themes[id];

  it('uses plain hex colors everywhere', () => {
    const all = [...Object.values(themeVariables(theme)), ...theme.sky.bands, theme.sky.sun];
    for (const value of all) expect(value).toMatch(/^#[0-9A-F]{6}$/);
  });
  it('has text that reads well', () => {
    const weak = textPairs(theme)
      .map(([name, text, background]) => ({ name, ratio: Number(contrast(text, background).toFixed(2)) }))
      .filter((p) => p.ratio < 4.5);
    expect(weak).toEqual([]);
  });
  it('keeps selected code readable, and still shows what is selected', () => {
    const { selection, activeLine, match, ...inks } = theme.code;
    const weak = Object.entries(inks).filter(([, color]) => contrast(color, selection) < 3);
    expect(weak).toEqual([]);
    expect(contrast(selection, theme.colors.panel)).toBeGreaterThan(1.25);
  });
  it('shows controls and window buttons clearly', () => {
    const { colors: c, sky } = theme;
    expect(contrast(c.accent, c.panel)).toBeGreaterThanOrEqual(3);
    // The native window buttons sit on the frame in the IDE and on the sky everywhere else.
    expect(contrast(c.frameInk, sky.bands[0] ?? '')).toBeGreaterThanOrEqual(4.5);
  });
  it('has agent colors that stand out and can be told apart', () => {
    const { agents, colors } = theme;
    for (const color of agents) expect(contrast(color, colors.panel)).toBeGreaterThanOrEqual(3);
    const close: string[] = [];
    agents.forEach((color, i) => {
      if (difference(color, colors.accent) < 7) close.push(`${color} and the accent`);
      const next = agents[(i + 1) % agents.length] ?? color;
      for (const eyes of ALL_EYES) {
        const d = difference(color, next, eyes);
        if (d < (eyes === 'usual' ? 12 : 8)) close.push(`${color} and ${next} (${eyes}): ${d.toFixed(1)}`);
      }
      for (const other of agents.slice(i + 1)) {
        const d = difference(color, other);
        if (d < 7) close.push(`${color} and ${other}: ${d.toFixed(1)}`);
      }
    });
    expect(close).toEqual([]);
  });
  it('hands out agent colors that differ from the one before, and from removed lines', () => {
    const { agents, colors } = theme;
    const first = agents[AGENT_COLORS[0]] ?? '';
    for (const mark of [colors.removed, colors.changed]) {
      expect(difference(first, mark), `${first} and ${mark}`).toBeGreaterThanOrEqual(14);
    }
    AGENT_COLORS.slice(1).forEach((index, i) => {
      const [before = '', now = ''] = [agents[AGENT_COLORS[i] ?? 0], agents[index]];
      for (const eyes of ALL_EYES) {
        expect(difference(before, now, eyes), `${before} and ${now} (${eyes})`).toBeGreaterThanOrEqual(8);
      }
    });
  });
  it('has a name on every agent color that reads well', () => {
    const vars = themeVariables(theme);
    theme.agents.forEach((color, i) => {
      expect(contrast(vars[`--agent-${i}-ink`] ?? '', color), color).toBeGreaterThanOrEqual(4.5);
    });
  });
  it('has marks that are clear on the frame too', () => {
    const { colors: c } = theme;
    const vars = Object.entries(themeVariables(theme)).filter(([name]) => /[a-z0-9]-frame$/.test(name));
    expect(vars).toHaveLength(18);
    for (const [name, value] of vars) {
      const needed = /box|agent/.test(name) ? 3 : 4.5;
      for (const frame of [c.frame, c.frameHover, c.frameActive]) {
        expect(contrast(value, frame), `${name} on ${frame}`).toBeGreaterThanOrEqual(needed);
      }
    }
  });
  it('has kinds of box that can be read as text', () => {
    const vars = themeVariables(theme);
    for (const kind of ['function', 'component', 'hook', 'class', 'value', 'file']) {
      const color = vars[`--box-${kind}-text`] ?? '';
      expect(contrast(color, theme.colors.panel)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('keeps the six kinds of box apart', () => {
    const c = theme.colors;
    const boxes = [c.boxFunction, c.boxComponent, c.boxHook, c.boxClass, c.boxValue, c.boxFile];
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) expect(difference(a, b), `${a} and ${b}`).toBeGreaterThan(5);
    }
  });
});

it('covers every variable when Windows brings its own colors', () => {
  const names = Object.keys(themeVariables(themes.day)).sort();
  expect(Object.keys(windowsContrast()).sort()).toEqual(names);
});
it('keeps words, boxes and the paper apart when Windows brings its own colors', () => {
  const vars = windowsContrast();
  for (const name of ['box-function', 'box-file', 'agent-0', 'agent-7']) {
    expect(vars[`--${name}`], name).not.toBe(vars['--panel']);
    expect(vars[`--${name}`], name).not.toMatch(/^Button/);
    expect(vars[name.startsWith('box') ? '--box-ink' : `--${name}-ink`], name).toBe(vars['--panel']);
  }
});
