/** Should the opening play? The answer stays the same until it has played. */
import { PRODUCT } from '../../../shared';
import { useProject } from '../../state/project';
import { settingsNow } from '../../state/settings';

const KEY = `${PRODUCT.slug}.opening.day`;

export const dayOf = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const remembered = (): string | null => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};
export function rememberOpening(now = new Date()) {
  try {
    localStorage.setItem(KEY, dayOf(now));
  } catch {
    // No storage, so it plays again next time. That's fine.
  }
}

/** The film of the very first start plays over this window right now, in a window of its own. */
export const behindTheFilm = (): boolean => useProject.getState().app.firstOpening === true;
/** The film is over, or this window started again without it. */
export const filmIsOver = () => useProject.setState((s) => ({ app: { ...s.app, firstOpening: false } }));

export function shouldPlayOpening(now = new Date()): boolean {
  if (behindTheFilm()) return true;
  const { opening } = settingsNow().appearance;
  if (opening === 'never') return false;
  return opening === 'always' || remembered() !== dayOf(now);
}
