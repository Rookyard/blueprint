import { changeSettings, settingsNow } from '../../state/settings';

/** Sizes the whole app can have. The schema allows 0.85 to 1.4. */
export const SCALES = [0.85, 0.9, 1, 1.1, 1.25, 1.4];

/** One step bigger or smaller, for the zoom commands. Answers with the new size: 1.1 is 110%. */
export async function zoomInterface(direction: 'in' | 'out' | 'reset'): Promise<number> {
  const now = settingsNow().appearance.uiScale;
  const next =
    direction === 'reset'
      ? 1
      : direction === 'in'
        ? (SCALES.find((s) => s > now) ?? now)
        : (SCALES.findLast((s) => s < now) ?? now);
  if (next !== now) await changeSettings({ appearance: { uiScale: next } });
  return next;
}
