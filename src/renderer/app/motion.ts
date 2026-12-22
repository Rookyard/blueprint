import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useSettings } from '../state/settings';

/** Whether a media query fits right now, kept up to date. */
export function useMedia(query: string): boolean {
  // One question that keeps its answer current. Asking anew with every drawing adds up.
  const media = useMemo(() => (typeof matchMedia === 'function' ? matchMedia(query) : null), [query]);
  const subscribe = useCallback(
    (listener: () => void) => {
      media?.addEventListener('change', listener);
      return () => media?.removeEventListener('change', listener);
    },
    [media],
  );
  return useSyncExternalStore(subscribe, () => media?.matches ?? false);
}

/** One answer to "may this move?". Every animation in the app asks here. */
export function useMotion(): { calm: boolean; liveArt: boolean } {
  const setting = useSettings((s) => s.appearance.motion);
  const liveArt = useSettings((s) => s.appearance.liveArt);
  const system = useMedia('(prefers-reduced-motion: reduce)');
  return { calm: setting === 'calm' || (setting === 'system' && system), liveArt };
}
