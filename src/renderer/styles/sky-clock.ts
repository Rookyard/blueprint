import { useEffect, useState } from 'react';
import type { SkyThemeId } from '../../shared';
import { type DayHours, nextLook, skyFor } from './clock';

/** Calls back with the part of the day now, and again whenever the clock may have moved on. */
export function watchSky(hours: DayHours, tell: (sky: SkyThemeId) => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const look = () => {
    clearTimeout(timer);
    const now = new Date();
    tell(skyFor(now, hours));
    timer = setTimeout(look, nextLook(now, hours));
  };
  look();
  // Coming back to the window is when a wrong sky would be noticed, for example after sleep.
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
  }
  return () => {
    clearTimeout(timer);
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
    }
  };
}

/** The part of the day right now, by the person's own hours. */
export function useSky(hours: DayHours): SkyThemeId {
  const [sky, setSky] = useState(() => skyFor(new Date(), hours));
  useEffect(() => watchSky(hours, setSky), [hours]);
  return sky;
}
