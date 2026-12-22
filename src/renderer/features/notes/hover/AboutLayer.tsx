/**
 * The one floating card. It isn't drawn inside the row, tab or box it's about, so clicks in the
 * card never reach them.
 */
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef } from 'react';
import { baseName, nameOfSymbol } from '../../../../shared';
import { AboutBody } from '../card/AboutBody';
import css from './AboutLayer.module.css';
import { type AboutTarget, cardEnter, cardLeave, closeCard, connectHost, useOpenCard } from './controller';
import { type Box, placeCard, visiblePart } from './place';

const boxOf = (element: Element): Box => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
};
const nameOf = (target: AboutTarget) =>
  'symbolId' in target ? nameOfSymbol(target.symbolId) : baseName(target.path);
const same = (a: Box, b: Box) =>
  Math.abs(a.left - b.left) < 1 &&
  Math.abs(a.top - b.top) < 1 &&
  Math.abs(a.width - b.width) < 1 &&
  Math.abs(a.height - b.height) < 1;

export function AboutLayer() {
  const open = useOpenCard((s) => s.open);
  const card = useRef<HTMLDivElement>(null);
  const element = open?.anchor.element;
  const side = open?.anchor.side;

  useEffect(() => connectHost({ box: () => (card.current ? boxOf(card.current) : null) }), []);

  useLayoutEffect(() => {
    const floating = card.current;
    if (!floating || !element) return;
    const put = () => {
      // The interface scale setting zooms the page: positions are written in zoomed pixels.
      const zoom = (floating as { currentCSSZoom?: number }).currentCSSZoom ?? 1;
      const down = (n: number) => n / zoom;
      const view = { width: down(window.innerWidth), height: down(window.innerHeight) };
      const box = boxOf(element);
      const anchor = visiblePart(
        { left: down(box.left), top: down(box.top), width: down(box.width), height: down(box.height) },
        view,
      );
      floating.style.maxHeight = '';
      const size = { width: floating.offsetWidth, height: floating.offsetHeight };
      const place = placeCard(anchor, size, view, side);
      floating.style.maxHeight = `${Math.floor(place.maxHeight)}px`;
      floating.style.transform = `translate(${Math.round(place.left)}px, ${Math.round(place.top)}px)`;
      floating.dataset.side = place.side;
    };
    put();
    // Notes and connections can grow while the card is open.
    const grows = new ResizeObserver(put);
    const inside = floating.firstElementChild;
    if (inside) grows.observe(inside);
    // Panning, scrolling or folding moves the thing away from its card.
    let last = boxOf(element);
    let frame = requestAnimationFrame(function look() {
      const box = boxOf(element);
      if (!element.isConnected) return closeCard();
      if (!same(box, last)) {
        if (useOpenCard.getState().open?.by === 'pointer') return closeCard();
        last = box;
        put();
      }
      frame = requestAnimationFrame(look);
    });
    window.addEventListener('resize', put);
    return () => {
      grows.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', put);
    };
  }, [element, side]);

  const byKeyboard = open?.by === 'keyboard' ? open.count : 0;
  const openedAt = useRef(0);
  useEffect(() => {
    if (!byKeyboard) return;
    openedAt.current = performance.now();
    card.current?.focus();
  }, [byKeyboard]);

  if (!open) return null;
  const { target } = open.anchor;
  const id = 'symbolId' in target ? target.symbolId : target.path;
  return (
    <div
      ref={card}
      className={css.card}
      role="dialog"
      aria-label={`About ${nameOf(target)}`}
      tabIndex={-1}
      data-about-card
      data-swift={open.swift}
      onPointerEnter={cardEnter}
      onPointerLeave={cardLeave}
      // Pressing something in the card shouldn't take the keyboard away from the editor.
      onMouseDown={(e) => {
        if (open.by === 'pointer' && !(e.target as Element).closest('.selectable')) e.preventDefault();
      }}
      onKeyDown={(e) => walk(e)}
      onBlur={(e) => {
        if (open.by !== 'keyboard' || e.currentTarget.contains(e.relatedTarget) || !document.hasFocus()) {
          return;
        }
        // Opened from the command box, which gives the focus back to where it was as it closes.
        if (performance.now() - openedAt.current < 350) e.currentTarget.focus();
        else closeCard();
      }}
    >
      <AboutBody key={id} target={target} notes={open.anchor.notes} onLeave={() => closeCard()} />
    </div>
  );
}

/** Arrow keys walk through everything in the card. Tab past either end goes back to where you were. */
function walk(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
  const tab = event.key === 'Tab';
  if (!step && !tab) return;
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('button, a[href], [tabindex="0"]')];
  const at = stops.indexOf(document.activeElement as HTMLElement);
  const next = at + (step ?? (event.shiftKey ? -1 : 1));
  if (tab && next >= 0 && next < stops.length) return;
  event.preventDefault();
  if (tab) closeCard({ returnFocus: true });
  else stops[(next + stops.length) % stops.length]?.focus();
}
