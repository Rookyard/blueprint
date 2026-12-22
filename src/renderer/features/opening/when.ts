/** Should the opening play? The answer stays the same until it has played. */
import { PRODUCT } from '../../../shared';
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

export function shouldPlayOpening(now = new Date()): boolean {
  const { opening } = settingsNow().appearance;
  if (opening === 'never') return false;
  return opening === 'always' || remembered() !== dayOf(now);
}
