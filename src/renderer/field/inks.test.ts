import { expect, it } from 'vitest';
import { themes } from '../styles/themes';
import { contrast, inkOn, pictureInks } from './inks';

it('measures contrast the way the guidelines do', () => {
  expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
  expect(contrast('#777777', '#FFFFFF')).toBeCloseTo(4.48, 1);
});
it('takes the first ink that is clear enough, or the best there is', () => {
  expect(inkOn('#000000', ['#111111', '#AAAAAA', '#FFFFFF'], 3)).toBe('#AAAAAA');
  expect(inkOn('#000000', ['#111111', '#222222'], 3)).toBe('#222222');
});
it('keeps the wire and the boxes visible on the ground of every theme', () => {
  for (const theme of Object.values(themes)) {
    const inks = pictureInks(theme);
    expect(contrast(inks['--wire'] ?? '', theme.sky.ground), theme.name).toBeGreaterThanOrEqual(3);
    // Boxes are read by what's in them. Their outline only has to be there.
    expect(contrast(inks['--post'] ?? '', theme.sky.ground), theme.name).toBeGreaterThanOrEqual(1.25);
    // Small words on the sky are read against the ink that's cut around them.
    for (const name of ['--print-high', '--print-middle'])
      expect(contrast(inks[name] ?? '', theme.colors.frameInk), theme.name).toBeGreaterThanOrEqual(4.5);
  }
});
