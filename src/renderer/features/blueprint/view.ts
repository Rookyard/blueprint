/** Where the camera is over the sheet. Plain arithmetic, so it can be tested. */
import type { Bounds } from './model/layout';
import type { Size } from './model/measure';

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}
export const ZOOM_MIN = 0.12;
export const ZOOM_MAX = 2.5;
/** Below this, words can't be read, so a sheet that doesn't fit shows its start instead of all of it. */
const READABLE = 0.8;
/** When it nearly fits, seeing all of it beats the last bit of size. */
const SQUEEZED = 0.66;
/** On a big screen a small sheet is drawn a little larger than life. */
const ROOMY = 1.2;
/** Air around the sheet: less of it in a narrow pane, where the boxes need the room. */
const edgeOf = (pane: Size) => Math.min(44, Math.max(20, 20 + (pane.width - 600) * 0.12));
/** The key and the title block sit here. In a short pane the title block keeps itself small. */
const footOf = (pane: Size) => (pane.height > SHORT ? 106 : 84);
/** Also in `TitleBlock.module.css`. */
const SHORT = 520;

/** Less than this of a box at the edge looks like a mistake. */
const SLIVER = 0.35;
const slivers = (boxes: Bounds[], { x, y, zoom }: Camera, pane: Size) =>
  boxes.filter((box) => {
    const share = (start: number, length: number, offset: number, room: number) => {
      const from = start * zoom + offset;
      return (Math.min(room, from + length * zoom) - Math.max(0, from)) / (length * zoom);
    };
    const wide = share(box.x, box.width, x, pane.width);
    const tall = share(box.y, box.height, y, pane.height);
    return wide > 0 && tall > 0 && Math.min(wide, tall) < SLIVER;
  }).length;
/** A sheet that only just doesn't fit may be drawn this much larger, so its edge falls between boxes. */
const CUTS = [1, 1.04, 1.08, 1.12, 1.16];
const NEARLY = 0.45;

/**
 * Shows everything when it can be read. `all` shows everything no matter what. When a small sheet is cut,
 * the cut goes between the `boxes` if it can: the wires run off the edge, and no box is a sliver.
 */
export function fitCamera(
  bounds: Bounds,
  pane: Size,
  all = false,
  keep?: Bounds,
  boxes: Bounds[] = [],
): Camera {
  const edge = edgeOf(pane);
  const wide = Math.max(40, pane.width - edge * 2);
  const tall = Math.max(40, pane.height - edge - footOf(pane));
  const fits = Math.min(wide / Math.max(1, bounds.width), tall / Math.max(1, bounds.height), ROOMY);
  const axis = (
    zoom: number,
    start: number,
    length: number,
    room: number,
    focus?: { start: number; length: number },
  ) => {
    const slack = room - length * zoom;
    if (slack >= -1) return edge + slack / 2 - start * zoom;
    const at = focus ? (focus.start + focus.length / 2) * zoom - room / 2 : start * zoom;
    const most = (start + length) * zoom - room;
    return edge - Math.min(Math.max(at, start * zoom), most);
  };
  const at = (zoom: number): Camera => ({
    zoom,
    x: axis(zoom, bounds.x, bounds.width, wide, keep && { start: keep.x, length: keep.width }),
    y: axis(zoom, bounds.y, bounds.height, tall, keep && { start: keep.y, length: keep.height }),
  });
  if (all || fits >= SQUEEZED) return at(Math.max(ZOOM_MIN, fits));
  if (fits < NEARLY) return at(READABLE);
  const cameras = CUTS.map((by) => at(READABLE * by)).map((camera) => ({
    camera,
    bad: slivers(boxes, camera, pane),
  }));
  const least = Math.min(...cameras.map((c) => c.bad));
  return cameras.find((c) => c.bad === least)?.camera ?? at(READABLE);
}
/** So close to one box that it fills the pane. */
export function cameraInto(box: Bounds, pane: Size): Camera {
  const zoom = Math.min(ZOOM_MAX, Math.min(pane.width / box.width, pane.height / box.height) * 0.92);
  return {
    zoom,
    x: pane.width / 2 - (box.x + box.width / 2) * zoom,
    y: pane.height / 2 - (box.y + box.height / 2) * zoom,
  };
}
export function scaleCamera(camera: Camera, pane: Size, factor: number): Camera {
  const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, camera.zoom * factor));
  const by = zoom / camera.zoom;
  const cx = pane.width / 2;
  const cy = pane.height / 2;
  return { zoom, x: cx - (cx - camera.x) * by, y: cy - (cy - camera.y) * by };
}
/** Moves only as far as needed to bring a box into sight. Null when it already is. */
export function reveal(box: Bounds, camera: Camera, pane: Size): Camera | null {
  const margin = 32;
  const nudge = (start: number, length: number, offset: number, room: number) => {
    const from = start * camera.zoom + offset;
    const to = from + length * camera.zoom;
    if (from < margin) return margin - from;
    if (to > room - margin) return Math.max(margin - from, room - margin - to);
    return 0;
  };
  const dx = nudge(box.x, box.width, camera.x, pane.width);
  const dy = nudge(box.y, box.height, camera.y, pane.height - 40);
  return dx || dy ? { zoom: camera.zoom, x: camera.x + dx, y: camera.y + dy } : null;
}

/**
 * Where the small buttons of a box go: under it, or above it when that would be off the pane or behind
 * what's in the bottom corners. Sideways they stay in sight as long as their box is.
 */
export function besideBox(box: Bounds, camera: Camera, pane: Size, tools: Size): { x: number; y: number } {
  const gap = 8;
  const left = box.x * camera.zoom + camera.x;
  const right = left + box.width * camera.zoom;
  const top = box.y * camera.zoom + camera.y;
  const bottom = top + box.height * camera.zoom;
  const inSight = right > 0 && left < pane.width && bottom > 0 && top < pane.height;
  if (!inSight) return { x: left, y: bottom + gap };
  const lowest = pane.height - 96 - tools.height;
  const above = top - gap - tools.height;
  return {
    x: Math.max(gap, Math.min(left, pane.width - tools.width - gap)),
    y: bottom + gap <= lowest ? Math.max(gap, bottom + gap) : above >= gap ? above : Math.max(gap, lowest),
  };
}
