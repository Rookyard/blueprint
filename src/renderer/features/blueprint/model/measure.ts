/**
 * Sizes of boxes and places of pins, worked out from the words in them. Nothing has to be drawn first,
 * so the layout is ready before the picture is, and the same numbers draw saved pictures.
 * Box.module.css uses the same row heights.
 */
import type { Pin, Row, SceneBox } from './scene';

export const HEAD = 30;
export const SUB = 22;
export const ROW = 22;
export const FOOT = 25;
export const PAD = 6;
export const CHIP = 28;
/** Widths snap to this, so columns look drawn with a ruler. */
const STEP = 16;
/** Recursive in its code voice: every character is 0.6 of the size. */
const code = (text: string, size: number) => text.length * size * 0.6;
/** In its plain voice, on average. */
const plain = (text: string, size: number) => text.length * size * 0.54;

export interface Size {
  width: number;
  height: number;
}
const snap = (width: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.ceil(width / STEP) * STEP));

const MOST_LEFT = 150;
const MOST_RIGHT = 156;
export const pinWords = (pin: Pin) => (pin.more ? `${pin.more} more` : pin.label);
const leftWidth = (pin: Pin) =>
  Math.min(MOST_LEFT, code(pinWords(pin), 12) + (pin.type ? code(shortType(pin.type), 11) + 8 : 0));
const rightWidth = (pin: Pin) => Math.min(MOST_RIGHT, code(pinWords(pin), 12));
const widest = (pins: Pin[], width: (pin: Pin) => number) => Math.max(0, ...pins.map(width));

export function sizeOf(box: SceneBox): Size {
  switch (box.look) {
    case 'chip':
      return { width: snap(code(box.name, 12) + 38, 96, 240), height: CHIP };
    case 'short':
      return {
        width: snap(Math.max(code(box.name, 12.5) + 46, plain(box.where, 11) + 26), 144, 256),
        height: HEAD + SUB,
      };
    case 'file':
    case 'group': {
      const rows = widestRow(box);
      const head = code(box.name, 13) + 52;
      return {
        width: snap(Math.max(head, rows, plain(box.where, 11) + 24), 176, 304),
        height: HEAD + SUB + (box.rows.length ? box.rows.length * ROW + PAD * 2 : 0),
      };
    }
    case 'full': {
      const rows = Math.max(box.inputs.length, box.outputs.length);
      const left = widest(box.inputs, leftWidth);
      const right = widest(box.outputs, rightWidth);
      const head = code(box.name, 13) + plain(box.kind, 11) + 64;
      const body = left + right + (left && right ? 24 : 0) + 28;
      const foot = box.returns ? code(shortType(box.returns), 11) + 56 : 0;
      return {
        width: snap(Math.max(head, body, foot, plain(box.where, 11) + 24), 192, 336),
        height: HEAD + SUB + (rows ? rows * ROW + PAD * 2 : 0) + (box.returns ? FOOT : 0),
      };
    }
  }
}
function widestRow(box: SceneBox): number {
  const width = (row: Row) => {
    if (row.more) return 90;
    const tiles = row.tiles ? row.tiles.length * 9 + (row.extra ? 26 : 0) + 14 : 0;
    return code(row.name, 12) + tiles + (box.look === 'file' ? 46 : 26) + (row.inner ? 13 : 0);
  };
  return Math.max(0, ...box.rows.map(width));
}

/** A type short enough for a pin. The hover card has the whole of it. */
export function shortType(type: string): string {
  const one = type.replace(/\s+/g, ' ').trim();
  if (one.length <= 18) return one;
  if (one.startsWith('{')) return '{…}';
  if (one.includes('=>')) return '() => …';
  return `${one.slice(0, 16)}…`;
}

/** Where a wire arrives, from the box's top left corner. */
export function pinIn(box: SceneBox, pin: string | null): { x: number; y: number } {
  return { x: 0, y: pin === null ? headMiddle(box) : rowMiddle(box, pin) };
}
/** Where a wire leaves. */
export function pinOut(box: SceneBox, pin: string | null, size: Size): { x: number; y: number } {
  if (pin === null) return { x: size.width, y: headMiddle(box) };
  if (box.look !== 'full') return { x: size.width, y: rowMiddle(box, pin) };
  const index = box.outputs.findIndex((p) => p.id === pin);
  return { x: size.width, y: index === -1 ? headMiddle(box) : rowTop(index) + ROW / 2 };
}
const headMiddle = (box: SceneBox) => (box.look === 'chip' ? CHIP / 2 : HEAD / 2);
const rowTop = (index: number) => HEAD + SUB + PAD + index * ROW;
function rowMiddle(box: SceneBox, pin: string): number {
  const index = box.rows.findIndex((r) => r.id === pin);
  return index === -1 ? headMiddle(box) : rowTop(index) + ROW / 2;
}
