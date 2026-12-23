/**
 * A `title` says more about what's under the pointer, and the browser shows it in a box of its own that
 * looks like no other in the app. This shows the same words the way `Tooltip` does, for every `title`
 * there is, also on something the keyboard is on. For a button with an icon, use `Tooltip` itself.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import css from './Surface.module.css';

const WAIT = 450;
/** Above this much of a thing, its words go to the pointer and not to its middle. */
const WIDE = 280;
const TALL = 48;
const GAP = 8;

interface Said {
  text: string;
  /** Where the words belong: under the middle of this, or over it when there's no room. */
  x: number;
  top: number;
  bottom: number;
}

export function Titles() {
  const [said, setSaid] = useState<Said | null>(null);
  useEffect(() => {
    let on: { element: Element; text: string; taken: boolean; watch: MutationObserver | null } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pointer = { x: 0, y: 0 };

    const leave = () => {
      clearTimeout(timer);
      if (!on) return;
      on.watch?.disconnect();
      // It's back before anyone else asks for it: screen readers and React both know it as it was.
      if (on.taken && !on.element.hasAttribute('title')) on.element.setAttribute('title', on.text);
      on = null;
      setSaid(null);
    };
    const show = (byPointer: boolean) => {
      if (!on?.element.isConnected) return leave();
      const box = on.element.getBoundingClientRect();
      const middle = box.x + box.width / 2;
      const tall = byPointer && box.height > TALL;
      setSaid({
        text: on.text,
        x: byPointer && box.width > WIDE ? pointer.x : middle,
        top: tall ? pointer.y - 4 : box.top,
        bottom: tall ? pointer.y + 14 : box.bottom,
      });
    };
    const arrive = (element: Element, byPointer: boolean) => {
      leave();
      const text = element.getAttribute('title');
      if (!text) return;
      on = { element, text, taken: byPointer, watch: null };
      if (byPointer) {
        // Without the attribute the browser has nothing to show. Words that change meanwhile count too.
        element.removeAttribute('title');
        on.watch = new MutationObserver(() => {
          const next = element.getAttribute('title');
          if (!on || !next) return;
          on.text = next;
          element.removeAttribute('title');
          setSaid((now) => now && { ...now, text: next });
        });
        on.watch.observe(element, { attributeFilter: ['title'] });
      }
      timer = setTimeout(() => show(byPointer), WAIT);
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !(e.target instanceof Element)) return;
      pointer = { x: e.clientX, y: e.clientY };
      const element = e.target.closest('[title]');
      if (on?.taken && on.element.contains(e.target) && !(element && on.element.contains(element))) return;
      if (element && e.buttons === 0) arrive(element, true);
      else leave();
    };
    const move = (e: PointerEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
    };
    const focus = (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.matches('[title]:focus-visible')) arrive(e.target, false);
      else if (!on?.taken) leave();
    };
    const all = { capture: true, passive: true };
    document.addEventListener('pointerover', over, all);
    document.addEventListener('pointermove', move, all);
    document.addEventListener('focusin', focus, all);
    const ends = ['pointerdown', 'keydown', 'wheel', 'scroll', 'dragstart'] as const;
    for (const name of ends) document.addEventListener(name, leave, all);
    document.documentElement.addEventListener('pointerleave', leave);
    window.addEventListener('blur', leave);
    return () => {
      leave();
      document.removeEventListener('pointerover', over, all);
      document.removeEventListener('pointermove', move, all);
      document.removeEventListener('focusin', focus, all);
      for (const name of ends) document.removeEventListener(name, leave, all);
      document.documentElement.removeEventListener('pointerleave', leave);
      window.removeEventListener('blur', leave);
    };
  }, []);
  return said && <Words {...said} />;
}

function Words({ text, x, top, bottom }: Said) {
  const box = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words have another size
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const { offsetWidth: width, offsetHeight: height } = element;
    const { clientWidth, clientHeight } = document.documentElement;
    const left = Math.max(GAP, Math.min(clientWidth - width - GAP, x - width / 2));
    const under = bottom + GAP;
    const y = under + height + GAP > clientHeight ? Math.max(GAP, top - height - GAP) : under;
    element.style.left = `${Math.round(left)}px`;
    element.style.top = `${Math.round(y)}px`;
  }, [text, x, top, bottom]);
  return (
    <div ref={box} className={`${css.tooltip} ${css.title}`} aria-hidden="true">
      {text}
    </div>
  );
}
