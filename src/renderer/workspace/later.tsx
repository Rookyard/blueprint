/** Screens that aren't needed for the first picture. Their code is fetched a moment after it. */
import { type ComponentType, lazy, useEffect, useState } from 'react';

const waiting = new Set<() => Promise<unknown>>();

/**
 * `component: later(() => import('./Timeline').then((m) => m.Timeline))`. Once the code is there,
 * and that's long before anyone gets to click, it draws like any other component.
 */
export function later<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let ready: ComponentType<P> | null = null;
  const fetchNow = async () => {
    ready ??= await load();
    waiting.delete(fetchNow);
    return ready;
  };
  waiting.add(fetchNow);
  const Waits = lazy(async () => ({ default: await fetchNow() }));
  // biome-ignore lint/correctness/noComponentHookFactories: called once per screen, when the app loads
  return function Later(props: P) {
    // Stays the one it began with, or a screen would start over when its code arrives.
    const [Screen] = useState<ComponentType<P>>(() => ready ?? (Waits as unknown as ComponentType<P>));
    return <Screen {...props} />;
  };
}

/** Fetches the rest, one screen at a time, whenever the app has nothing better to do. */
export function fetchTheRest(): () => void {
  let stopped = false;
  const quiet = () =>
    new Promise<void>((resolve) => {
      if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 400 });
      else setTimeout(resolve, 20);
    });
  void (async () => {
    for (const fetchNow of [...waiting]) {
      await quiet();
      if (stopped) return;
      // It's tried again when the screen is really opened, and then the person hears about it.
      await fetchNow().catch(() => {});
    }
  })();
  return () => {
    stopped = true;
  };
}

/** How long a room takes to come in. */
const COMES_IN = 900;
/**
 * Fetches the rest once the opening is over and the room behind it stands. Taking in the code of a whole
 * screen holds a slow computer up, and that would show in whatever is moving.
 */
export function useTheRest(may: boolean) {
  useEffect(() => {
    if (!may) return;
    let stop = () => {};
    const timer = setTimeout(() => {
      stop = fetchTheRest();
    }, COMES_IN);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [may]);
}
