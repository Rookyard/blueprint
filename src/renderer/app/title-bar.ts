/** The native Windows buttons sit on whatever is behind them: the sky outside, the frame in the IDE. */

import { api } from '../api';
import type { Theme } from '../styles/themes';

export function colorTitleBar(on: 'sky' | 'frame', { colors, sky }: Theme) {
  const background = on === 'sky' ? (sky.bands[0] ?? colors.frame) : colors.frame;
  void api.app.setTitleBar({ background, symbols: colors.frameInk });
}
