/** Where a floating card goes. Plain numbers in, plain numbers out, so it can be tested. */
export type Side = 'top' | 'bottom' | 'left' | 'right';
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Placement {
  left: number;
  top: number;
  side: Side;
  /** The card scrolls inside when it would be taller than this. */
  maxHeight: number;
}

/** Space between the card and the thing it's about, and between the card and the window's edge. */
export const GAP = 8;
const EDGE = 8;
/** A card shorter than this is no use: try another side first. */
const LOW = 220;

const opposite: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

/** The part of a box that's inside the window. */
export function visiblePart(box: Box, view: Size): Box {
  const left = clamp(box.left, 0, view.width);
  const top = clamp(box.top, 0, view.height);
  return {
    left,
    top,
    width: clamp(box.left + box.width, 0, view.width) - left,
    height: clamp(box.top + box.height, 0, view.height) - top,
  };
}

/**
 * Puts the card beside its anchor and never on top of it. Takes the side that was asked for when
 * the card fits there, then the opposite one, then the others. When it fits nowhere, the side with
 * the most room wins and the card gets shorter.
 */
export function placeCard(anchor: Box, card: Size, view: Size, wanted: Side = 'right'): Placement {
  const right = anchor.left + anchor.width;
  const bottom = anchor.top + anchor.height;
  const full = view.height - 2 * EDGE;
  const room: Record<Side, Size> = {
    left: { width: anchor.left - GAP - EDGE, height: full },
    right: { width: view.width - right - GAP - EDGE, height: full },
    top: { width: view.width - 2 * EDGE, height: anchor.top - GAP - EDGE },
    bottom: { width: view.width - 2 * EDGE, height: view.height - bottom - GAP - EDGE },
  };
  const beside: Side[] = wanted === 'left' || wanted === 'right' ? ['bottom', 'top'] : ['right', 'left'];
  const order: Side[] = [wanted, opposite[wanted], ...beside];
  const fits = (side: Side, height: number) =>
    room[side].width >= card.width && room[side].height >= Math.min(height, full);
  const side =
    order.find((s) => fits(s, card.height)) ??
    order.find((s) => fits(s, LOW)) ??
    order.reduce((best, s) => (area(room[s], card) > area(room[best], card) ? s : best));

  const maxHeight = Math.max(room[side].height, 80);
  const height = Math.min(card.height, maxHeight);
  const along = {
    // Lines up with the top or left of the anchor, then slides to stay in the window.
    top: clamp(anchor.top, EDGE, Math.max(EDGE, view.height - EDGE - height)),
    left: clamp(anchor.left, EDGE, Math.max(EDGE, view.width - EDGE - card.width)),
  };
  if (side === 'right') return { side, maxHeight, top: along.top, left: right + GAP };
  if (side === 'left') return { side, maxHeight, top: along.top, left: anchor.left - GAP - card.width };
  if (side === 'bottom') return { side, maxHeight, left: along.left, top: bottom + GAP };
  return { side, maxHeight, left: along.left, top: anchor.top - GAP - height };
}
const area = (room: Size, card: Size) =>
  Math.max(0, Math.min(room.width, card.width)) * Math.max(0, Math.min(room.height, card.height));

export interface Point {
  x: number;
  y: number;
}
/**
 * True while the pointer is on its way from where it left the anchor to the card, so passing over
 * a neighbour doesn't swap the card away.
 */
export function onTheWay(from: Point, to: Point, card: Box): boolean {
  const right = card.left + card.width;
  const bottom = card.top + card.height;
  // The two corners of the card that are the widest apart as seen from the start.
  const near: [Point, Point] =
    from.x <= card.left
      ? [
          { x: card.left, y: card.top },
          { x: card.left, y: bottom },
        ]
      : from.x >= right
        ? [
            { x: right, y: card.top },
            { x: right, y: bottom },
          ]
        : from.y <= card.top
          ? [
              { x: card.left, y: card.top },
              { x: right, y: card.top },
            ]
          : [
              { x: card.left, y: bottom },
              { x: right, y: bottom },
            ];
  const cross = (a: Point, b: Point, p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  const one = cross(from, near[0], to);
  const two = cross(near[0], near[1], to);
  const three = cross(near[1], from, to);
  return (one >= 0 && two >= 0 && three >= 0) || (one <= 0 && two <= 0 && three <= 0);
}
