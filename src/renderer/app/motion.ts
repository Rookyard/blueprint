import { useCallback, useSyncExternalStore } from 'react';
import { useSettings } from '../state/settings';

/** Whether a media query fits right now, kept up to date. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (typeof matchMedia !== 'function') return () => {};
      const media = matchMedia(query);
      media.addEventListener('change', listener);
      return () => media.removeEventListener('change', listener);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => typeof matchMedia === 'function' && matchMedia(query).matches);
}

/** One answer to "may this move?". Every animation in the app asks here. */
export function useMotion(): { calm: boolean; liveArt: boolean } {
  const setting = useSettings((s) => s.appearance.motion);
  const liveArt = useSettings((s) => s.appearance.liveArt);
  const system = useMedia('(prefers-reduced-motion: reduce)');
  return { calm: setting === 'calm' || (setting === 'system' && system), liveArt };
}
