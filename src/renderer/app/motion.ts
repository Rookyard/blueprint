import { useSyncExternalStore } from 'react';
import { useSettings } from '../state/settings';

const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

/** One answer to "may this move?". Every animation in the app asks here. */
export function useMotion(): { calm: boolean; liveArt: boolean } {
  const setting = useSettings((s) => s.appearance.motion);
  const liveArt = useSettings((s) => s.appearance.liveArt);
  const system = useSyncExternalStore(
    (listener) => {
      query?.addEventListener('change', listener);
      return () => query?.removeEventListener('change', listener);
    },
    () => query?.matches ?? false,
  );
  return { calm: setting === 'calm' || (setting === 'system' && system), liveArt };
}
