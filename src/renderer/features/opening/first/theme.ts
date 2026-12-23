import type { Settings, ThemeId } from '../../../../shared';
import { skyFor } from '../../../styles/clock';
import { type Theme, themes } from '../../../styles/themes';

/** The theme the window will have when the film arrives there. The same choice as in `ThemeProvider`. */
export function themeFor(
  { theme, hours }: Pick<Settings['appearance'], 'theme' | 'hours'>,
  now: Date,
  contrast: 'dark' | 'light' | null,
): Theme {
  if (contrast) return themes[contrast === 'dark' ? 'contrast' : 'vellum'];
  return themes[theme === 'auto' ? skyFor(now, hours) : (theme as ThemeId)];
}
