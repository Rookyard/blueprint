import { type RefObject, useEffect, useLayoutEffect, useState } from 'react';

type Box = Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>;

/**
 * Keeps the newest entry in sight for as long as the person is there, whatever makes room or takes it:
 * a new entry, one that grows, the line about what's going on, or the writing box below. Scrolling up
 * ends it at once, even by a little, and scrolling back down starts it again.
 */
export function stayAtNewest(box: () => Box | null) {
  let staying = true;
  let top = 0;
  const pin = () => {
    const el = box();
    if (!staying || !el) return;
    el.scrollTop = el.scrollHeight;
    // The news about this scroll comes a frame later, and the person may scroll up before that.
    top = el.scrollTop;
  };
  return {
    pin,
    stay() {
      staying = true;
      pin();
    },
    leave() {
      staying = false;
    },
    onScroll() {
      const el = box();
      if (!el) return;
      const left = el.scrollHeight - el.clientHeight - el.scrollTop;
      if (el.scrollTop < top && left > 2) staying = false;
      else if (left <= 40) staying = true;
      top = el.scrollTop;
    },
  };
}

export function useNewest(scroller: RefObject<HTMLElement | null>) {
  const [newest] = useState(() => stayAtNewest(() => scroller.current));
  useLayoutEffect(newest.pin);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const watch = new ResizeObserver(newest.pin);
    watch.observe(el);
    for (const child of el.children) watch.observe(child);
    return () => watch.disconnect();
  }, [scroller, newest]);
  return newest;
}
