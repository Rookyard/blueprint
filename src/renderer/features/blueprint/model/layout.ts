/**
 * Puts boxes in columns, callers on the left and what they call on the right. Dagre decides the
 * columns and a first order. Then each box moves up or down until its wires run as straight as they
 * can from the exact pins they leave.
 *
 * A picture that's already on screen keeps its places: only new boxes look for a free spot.
 */
import { layout as dagre, graphlib } from '@dagrejs/dagre';
import { pinIn, pinOut, type Size, sizeOf } from './measure';
import type { Scene, SceneBox, SceneWire } from './scene';

export interface Point {
  x: number;
  y: number;
}
export interface Layout {
  places: Map<string, Point>;
  sizes: Map<string, Size>;
  /** Points a long wire passes through, so it goes between boxes and not under them. */
  via: Map<string, Point[]>;
}

const GAP_X = 80;
const GAP_Y = 34;
const GAP_CHIP = 12;
const WIRE_LANE = 16;

/** One thing in a column: a box, or a long wire passing through. */
interface Slot {
  id: string;
  width: number;
  height: number;
  column: number;
  y: number;
  /** `short` boxes have nothing written under them, so they can sit closer. */
  look: 'box' | 'short' | 'lane';
}
interface Tie {
  from: Slot;
  to: Slot;
  /** Height of the pin inside each slot. */
  out: number;
  into: number;
}

export function arrange(scene: Scene): Layout {
  const sizes = new Map(scene.boxes.map((b) => [b.id, sizeOf(b)] as const));
  const boxes = new Map(scene.boxes.map((b) => [b.id, b] as const));
  const wires = scene.wires.filter(
    (w) => !w.minor && w.from !== w.to && boxes.has(w.from) && boxes.has(w.to),
  );
  const tied = new Set(wires.flatMap((w) => [w.from, w.to]));
  const wired = scene.boxes.filter((b) => tied.has(b.id));
  const loose = scene.boxes.filter((b) => !tied.has(b.id));

  const places = new Map<string, Point>();
  const via = new Map<string, Point[]>();
  if (wired.length > 0) placeColumns(wired, wires, sizes, places, via);
  placeLoose(loose, sizes, places);
  return { places, sizes, via };
}

function placeColumns(
  boxes: SceneBox[],
  wires: SceneWire[],
  sizes: Map<string, Size>,
  places: Map<string, Point>,
  via: Map<string, Point[]>,
) {
  const graph = new graphlib.Graph({ multigraph: true });
  graph.setGraph({
    rankdir: 'LR',
    nodesep: GAP_Y,
    ranksep: GAP_X,
    ranker: 'network-simplex',
    acyclicer: 'greedy',
  });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const b of boxes) graph.setNode(b.id, { ...size(sizes, b.id) });
  for (const w of wires) {
    if (!graph.hasEdge(w.from, w.to)) graph.setEdge(w.from, w.to, { weight: Math.min(20, w.links.length) });
  }
  // Pages are where people come in, so they stand below each other on the left.
  const reached = new Set(wires.map((w) => w.to));
  const pages = boxes.filter((b) => b.isPage && !reached.has(b.id));
  if (pages.length > 1) {
    graph.setNode('door', { width: 0, height: 0 });
    for (const page of pages) graph.setEdge('door', page.id, { weight: 100 });
  }
  dagre(graph);

  const at = (id: string) => graph.node(id) as unknown as Point & Size;
  const middles = [...new Set(boxes.map((b) => Math.round(at(b.id).x)))].sort((a, b) => a - b);
  const slots = new Map<string, Slot>();
  for (const b of boxes) {
    const node = at(b.id);
    const { width, height } = size(sizes, b.id);
    const column = middles.indexOf(Math.round(node.x));
    slots.set(b.id, {
      id: b.id,
      width,
      height,
      column,
      y: node.y - height / 2,
      look: b.look === 'short' ? 'short' : 'box',
    });
  }
  const boxOf = new Map(boxes.map((b) => [b.id, b] as const));
  const columns = foldTall(middles.length, [...slots.values()]);

  // A wire that skips columns gets a lane in each one it passes.
  const ties: Tie[] = [];
  const lanes = new Map<string, Slot[]>();
  for (const w of wires) {
    const from = slots.get(w.from);
    const to = slots.get(w.to);
    const a = boxOf.get(w.from);
    const b = boxOf.get(w.to);
    if (!from || !to || !a || !b || to.column <= from.column) continue;
    const out = pinOut(a, w.fromPin, size(sizes, w.from)).y;
    const into = pinIn(b, w.toPin).y;
    let last: { slot: Slot; pin: number } = { slot: from, pin: out };
    for (let c = from.column + 1; c < to.column; c++) {
      const share = (c - from.column) / (to.column - from.column);
      const y = (from.y + out) * (1 - share) + (to.y + into) * share;
      const lane: Slot = { id: `${w.id} ${c}`, width: 0, height: WIRE_LANE, column: c, y, look: 'lane' };
      columns[c]?.push(lane);
      lanes.set(w.id, [...(lanes.get(w.id) ?? []), lane]);
      ties.push({ from: last.slot, to: lane, out: last.pin, into: WIRE_LANE / 2 });
      last = { slot: lane, pin: WIRE_LANE / 2 };
    }
    ties.push({ from: last.slot, to, out: last.pin, into });
  }
  straighten(columns, ties);

  let x = 0;
  const lefts: number[] = [];
  for (const column of columns) {
    lefts.push(x);
    x += Math.max(0, ...column.map((s) => s.width)) + GAP_X;
  }
  const top = Math.min(...columns.flat().map((s) => s.y));
  for (const slot of slots.values()) {
    places.set(slot.id, { x: lefts[slot.column] ?? 0, y: Math.round(slot.y - top) });
  }
  for (const [id, list] of lanes) {
    const points = list.flatMap((lane) => {
      const left = lefts[lane.column] ?? 0;
      const width = Math.max(0, ...(columns[lane.column] ?? []).map((s) => s.width));
      const y = Math.round(lane.y - top + WIRE_LANE / 2);
      return [
        { x: left - 14, y },
        { x: left + width + 14, y },
      ];
    });
    via.set(id, points);
  }
}

const FOLD_SHORT = 10;
const TALLEST = 1400;
/**
 * A long column becomes two or three, with its boxes dealt out over them. Wires run through the
 * gaps, and the picture stays a shape that fits a screen.
 */
function foldTall(count: number, slots: Slot[]): Slot[][] {
  const columns: Slot[][] = Array.from({ length: count }, () => []);
  for (const slot of slots) columns[slot.column]?.push(slot);
  const folded = columns.flatMap((column, index) => {
    const ends = count > 1 && (index === 0 || index === count - 1);
    const tall = column.reduce((sum, s) => sum + s.height + (s.look === 'short' ? 20 : GAP_Y), 0);
    const short = ends && column.length >= FOLD_SHORT && column.every((s) => s.look === 'short');
    const parts = Math.min(3, short ? Math.max(2, Math.ceil(tall / TALLEST)) : Math.ceil(tall / TALLEST));
    if (parts < 2) return [column];
    const dealt: Slot[][] = Array.from({ length: parts }, () => []);
    [...column]
      .sort((a, b) => a.y - b.y)
      .forEach((slot, i) => {
        dealt[i % parts]?.push(slot);
      });
    return index === 0 && count > 1 ? dealt.reverse() : dealt;
  });
  folded.forEach((column, index) => {
    for (const slot of column) slot.column = index;
  });
  return folded;
}

function straighten(columns: Slot[][], ties: Tie[]) {
  const into = new Map<Slot, Tie[]>();
  const out = new Map<Slot, Tie[]>();
  for (const tie of ties) {
    into.set(tie.to, [...(into.get(tie.to) ?? []), tie]);
    out.set(tie.from, [...(out.get(tie.from) ?? []), tie]);
  }
  const wish = (slot: Slot, side: 'left' | 'right' | 'both'): number => {
    const goals: number[] = [];
    if (side !== 'right') for (const t of into.get(slot) ?? []) goals.push(t.from.y + t.out - t.into);
    if (side !== 'left') for (const t of out.get(slot) ?? []) goals.push(t.to.y + t.into - t.out);
    if (goals.length === 0) return slot.y;
    return goals.reduce((a, b) => a + b, 0) / goals.length;
  };
  const settleColumn = (column: Slot[], side: 'left' | 'right' | 'both', reorder: boolean) => {
    const goals = new Map(column.map((s) => [s, wish(s, side)] as const));
    const goal = (s: Slot) => goals.get(s) ?? s.y;
    // Order by where the wires come from, not by the top of the box.
    const key = (s: Slot) => (reorder ? goal(s) + pinHeight(into.get(s)) : s.y);
    column.sort((a, b) => key(a) - key(b) || a.id.localeCompare(b.id));
    spread(column, goal);
  };
  const pinHeight = (list: Tie[] | undefined) => list?.[0]?.into ?? 15;
  for (let round = 0; round < 10; round++) {
    const reorder = round < 7;
    for (let c = 1; c < columns.length; c++) settleColumn(columns[c] ?? [], 'left', reorder);
    for (let c = columns.length - 2; c >= 0; c--) {
      settleColumn(columns[c] ?? [], round < 5 ? 'right' : 'both', reorder && c > 0 && round % 2 === 1);
    }
  }
  for (let c = 1; c < columns.length; c++) settleColumn(columns[c] ?? [], 'both', false);
  // The first column has the last word, so a lone caller ends up exactly level with what it calls.
  settleColumn(columns[0] ?? [], 'right', false);
}

function gapBetween(above: Slot, below: Slot): number {
  if (above.look === 'lane' && below.look === 'lane') return 6;
  if (above.look === 'lane' || below.look === 'lane') return above.look === 'box' ? 20 : 10;
  return above.look === 'short' ? 20 : GAP_Y;
}
/** Puts a sorted column as close to its wishes as it can without overlaps. */
function spread(column: Slot[], goal: (slot: Slot) => number) {
  const blocks: Array<{ sum: number; count: number }> = [];
  const starts: number[] = [];
  let offset = 0;
  column.forEach((slot, i) => {
    const before = column[i - 1];
    if (before) offset += before.height + gapBetween(before, slot);
    starts.push(offset);
    blocks.push({ sum: goal(slot) - offset, count: 1 });
    for (;;) {
      const last = blocks.at(-1);
      const prior = blocks.at(-2);
      if (!last || !prior || prior.sum / prior.count <= last.sum / last.count) break;
      prior.sum += last.sum;
      prior.count += last.count;
      blocks.pop();
    }
  });
  let index = 0;
  for (const block of blocks) {
    for (let i = 0; i < block.count; i++, index++) {
      const slot = column[index];
      if (slot) slot.y = block.sum / block.count + (starts[index] ?? 0);
    }
  }
}

/** Boxes without wires sit in tidy rows under the picture. */
function placeLoose(boxes: SceneBox[], sizes: Map<string, Size>, places: Map<string, Point>) {
  if (boxes.length === 0) return;
  const frame = boundsOf(places, sizes);
  const wide = Math.max(frame.width, Math.min(1080, 320 * Math.ceil(Math.sqrt(boxes.length))));
  let x = frame.x;
  let y = frame.height > 0 ? frame.y + frame.height + 64 : 0;
  let tall = 0;
  let last = boxes[0]?.look;
  for (const box of boxes) {
    const { width, height } = size(sizes, box.id);
    const chip = box.look === 'chip';
    if ((x > frame.x && x + width > frame.x + wide) || (last === 'chip') !== chip) {
      x = frame.x;
      y += tall + (last === 'chip' && chip ? GAP_CHIP : GAP_Y);
      tall = 0;
    }
    last = box.look;
    places.set(box.id, { x, y });
    x += width + (chip ? GAP_CHIP : GAP_Y);
    tall = Math.max(tall, height);
  }
}

/** Keeps every box where it is and finds room only for new ones. */
export function keepArranged(scene: Scene, before: Layout): Layout {
  const sizes = new Map(scene.boxes.map((b) => [b.id, sizeOf(b)] as const));
  const places = new Map<string, Point>();
  for (const box of scene.boxes) {
    const place = before.places.get(box.id);
    if (place) places.set(box.id, place);
  }
  if (places.size === 0) return arrange(scene);
  const boxes = new Map(scene.boxes.map((b) => [b.id, b] as const));

  // A box that got taller pushes down only what would end up closer than it was.
  for (const box of scene.boxes) {
    const at = places.get(box.id);
    const old = before.sizes.get(box.id);
    if (at && old && old.height < size(sizes, box.id).height) {
      makeRoom(box.id, at.y + old.height, places, sizes);
    }
  }
  const waiting = scene.boxes.filter((b) => !places.has(b.id));
  for (let tries = waiting.length; waiting.length > 0 && tries >= 0; ) {
    const index = waiting.findIndex((b) => scene.wires.some((w) => placedNeighbor(w, b.id, places)));
    const [box] = waiting.splice(Math.max(0, index), 1);
    if (!box) break;
    const mine = size(sizes, box.id);
    const wire = scene.wires.find((w) => placedNeighbor(w, box.id, places));
    let want: Point;
    if (wire) {
      const calledBy = wire.to === box.id;
      const other = calledBy ? wire.from : wire.to;
      const at = places.get(other) ?? { x: 0, y: 0 };
      const otherBox = boxes.get(other);
      const theirs = size(sizes, other);
      const pin = otherBox
        ? (calledBy ? pinOut(otherBox, wire.fromPin, theirs) : pinIn(otherBox, wire.toPin)).y
        : 0;
      const x = calledBy ? at.x + theirs.width + GAP_X : at.x - GAP_X - mine.width;
      want = { x: lineUp(x, places), y: at.y + pin - pinIn(box, null).y };
    } else {
      const frame = boundsOf(places, sizes);
      want = { x: frame.x, y: frame.y + frame.height + GAP_Y };
    }
    places.set(box.id, freeSpot(want, mine, places, sizes));
  }
  const via = new Map<string, Point[]>();
  for (const wire of scene.wires) {
    const points = before.via.get(wire.id);
    if (points) via.set(wire.id, moveAlong(points, before, { places, sizes }));
  }
  return { places, sizes, via };
}
/** A wire that runs level under a box goes down with it, together with the ones beside it. */
function moveAlong(
  via: readonly Point[],
  before: Pick<Layout, 'places' | 'sizes'>,
  after: Pick<Layout, 'places' | 'sizes'>,
): Point[] {
  const bottom = ({ places, sizes }: typeof before, id: string) =>
    (places.get(id)?.y ?? 0) + size(sizes, id).height;
  return via.map((point, i) => {
    const other = via[i % 2 === 0 ? i + 1 : i - 1] ?? point;
    const [left, right] = [Math.min(point.x, other.x), Math.max(point.x, other.x)];
    let down = 0;
    for (const [id, p] of before.places) {
      if (!after.places.has(id) || p.x > right || p.x + size(before.sizes, id).width < left) continue;
      const above = point.y - bottom(before, id);
      if (above >= 0 && above < 64) down = Math.max(down, bottom(after, id) - bottom(before, id));
    }
    return { x: point.x, y: point.y + down };
  });
}
const placedNeighbor = (w: SceneWire, id: string, places: Map<string, Point>) =>
  w.from !== w.to && ((w.to === id && places.has(w.from)) || (w.from === id && places.has(w.to)));

/** Uses an existing column's left edge when there's one close by. */
function lineUp(x: number, places: Map<string, Point>): number {
  let best = x;
  let distance = 72;
  for (const p of places.values()) {
    if (Math.abs(p.x - x) < distance) {
      distance = Math.abs(p.x - x);
      best = p.x;
    }
  }
  return Math.round(best);
}
const overlaps = (a: Point, s: Size, b: Point, t: Size, margin: number) =>
  a.x < b.x + t.width + margin &&
  b.x < a.x + s.width + margin &&
  a.y < b.y + t.height + margin &&
  b.y < a.y + s.height + margin;

function freeSpot(want: Point, mine: Size, places: Map<string, Point>, sizes: Map<string, Size>): Point {
  const near = [...places]
    .map(([id, p]) => ({ p, s: size(sizes, id) }))
    .filter(({ p, s }) => want.x < p.x + s.width + 24 && p.x < want.x + mine.width + 24);
  const free = (y: number) => near.every(({ p, s }) => !overlaps({ x: want.x, y }, mine, p, s, 24));
  const spots = [
    want.y,
    ...near.flatMap(({ p, s }) => [p.y + s.height + GAP_Y, p.y - mine.height - GAP_Y]),
  ].filter(free);
  spots.sort((a, b) => Math.abs(a - want.y) - Math.abs(b - want.y));
  return { x: want.x, y: Math.round(spots[0] ?? want.y) };
}
/** Boxes under this one keep the space they had above them, up to the usual gap. `was` is its old bottom. */
function makeRoom(id: string, was: number, places: Map<string, Point>, sizes: Map<string, Size>) {
  const at = places.get(id);
  if (!at) return;
  const mine = size(sizes, id);
  const downwards = [...places].sort((a, b) => a[1].y - b[1].y).map(([other]) => other);
  for (const other of downwards) {
    const p = places.get(other) ?? at;
    const theirs = size(sizes, other);
    const gap = Math.max(GAP_CHIP, Math.min(p.y - was, GAP_Y));
    if (other === id || p.y <= at.y || !overlaps(at, mine, p, theirs, gap)) continue;
    places.set(other, { x: p.x, y: at.y + mine.height + gap });
    makeRoom(other, p.y + theirs.height, places, sizes);
  }
}

export interface Bounds extends Size, Point {}
export function boundsOf(places: Map<string, Point>, sizes: Map<string, Size>): Bounds {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [id, p] of places) {
    const s = size(sizes, id);
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x + s.width);
    bottom = Math.max(bottom, p.y + s.height);
  }
  if (left === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: left, y: top, width: right - left, height: bottom - top };
}
/** Room for "4 more" beside a box. */
const STUB = 58;
/** Everything there is to see: the boxes and the stubs that lead off the sheet. */
export function frameOf(scene: Scene, { places, sizes }: Layout): Bounds {
  const all = boundsOf(places, sizes);
  let left = all.x;
  let right = all.x + all.width;
  for (const box of scene.boxes) {
    const at = places.get(box.id);
    if (!at) continue;
    if (box.moreIn > 0) left = Math.min(left, at.x - STUB);
    if (box.moreOut > 0 && box.look === 'short') {
      right = Math.max(right, at.x + size(sizes, box.id).width + STUB);
    }
  }
  return { ...all, x: left, width: right - left };
}
const size = (sizes: Map<string, Size>, id: string): Size => sizes.get(id) ?? { width: 0, height: 0 };

// Wires

const r = (n: number) => Math.round(n * 10) / 10;
/** Leaves and arrives level, like a cable hanging between two sockets. */
export function wirePath(from: Point, to: Point, via: readonly Point[] = [], back?: Lane): string {
  if (goesBack(from, to)) {
    const y = Math.min(from.y, to.y) - 40;
    return loopPath(from, to, back ?? { y, left: to.x - OUT, right: from.x + OUT });
  }
  let path = `M${r(from.x)} ${r(from.y)}`;
  let last = from;
  for (const next of [...via, to]) {
    if (next.x <= last.x) continue;
    if (Math.abs(next.y - last.y) < 0.5) path += `L${r(next.x)} ${r(next.y)}`;
    else {
      const pull = Math.min(Math.max(28, (next.x - last.x) * 0.5), 160);
      path += `C${r(last.x + pull)} ${r(last.y)} ${r(next.x - pull)} ${r(next.y)} ${r(next.x)} ${r(next.y)}`;
    }
    last = next;
  }
  return path;
}
/** For a wire that goes back: out, along a level that's free, and in from the left. */
function loopPath(from: Point, to: Point, { y, left, right }: Lane): string {
  const leave = Math.min(14, Math.abs(y - from.y) / 2) * (y < from.y ? -1 : 1);
  const arrive = Math.min(14, Math.abs(to.y - y) / 2) * (to.y < y ? -1 : 1);
  const [a, b] = [Math.abs(leave), Math.abs(arrive)];
  return [
    `M${r(from.x)} ${r(from.y)}`,
    `L${r(right - a)} ${r(from.y)}`,
    `Q${r(right)} ${r(from.y)} ${r(right)} ${r(from.y + leave)}`,
    `L${r(right)} ${r(y - leave)}`,
    `Q${r(right)} ${r(y)} ${r(right - a)} ${r(y)}`,
    `L${r(left + b)} ${r(y)}`,
    `Q${r(left)} ${r(y)} ${r(left)} ${r(y + arrive)}`,
    `L${r(left)} ${r(to.y - arrive)}`,
    `Q${r(left)} ${r(to.y)} ${r(left + b)} ${r(to.y)}`,
    `L${r(to.x)} ${r(to.y)}`,
  ].join('');
}

/** A level stretch of wire between two heights, kept clear of every box. */
export interface Lane {
  y: number;
  left: number;
  right: number;
}
/** How far a wire that goes back sticks out of its boxes before it turns. */
const OUT = 34;
/** Air between a lane and a box, and between two lanes. */
const AIR = 10;
const APART = 8;
export const goesBack = (from: Point, to: Point) => to.x - from.x < 24;

/** The nearest free height for a stretch from left to right. */
function freeLevel(left: number, right: number, ends: Point[], boxes: Bounds[], taken: Lane[]): number {
  const inWay = boxes.filter((b) => b.x < right + AIR && b.x + b.width > left - AIR);
  const free = (y: number) =>
    inWay.every((b) => y <= b.y - AIR || y >= b.y + b.height + AIR) &&
    taken.every((t) => t.right < left || t.left > right || Math.abs(t.y - y) >= APART);
  const far = (y: number) => ends.reduce((sum, p) => sum + Math.abs(p.y - y), 0);
  const middle = ends.reduce((sum, p) => sum + p.y, 0) / ends.length;
  // Under a box there may be a line that says who changed it.
  const levels = inWay.flatMap((b) => [
    ...[14, 22, 30].map((d) => b.y - d),
    ...[24, 32, 40].map((d) => b.y + b.height + d),
  ]);
  const best = [middle, ...levels].filter(free).sort((a, b) => far(a) - far(b))[0];
  return best ?? Math.min(...inWay.map((b) => b.y), ...ends.map((p) => p.y)) - 40;
}
/** The way back for a wire whose second box is to the left of its first, around everything in between. */
export function laneBack(from: Point, to: Point, boxes: Bounds[], taken: Lane[]): Lane {
  let left = to.x - OUT;
  let right = from.x + OUT;
  const y = freeLevel(left, right, [from, to], boxes, taken);
  // A box in the same column may be wider than the one this starts or ends at.
  const beside = (x: number, end: Point) =>
    boxes.filter(
      (b) =>
        b.x - AIR < x &&
        b.x + b.width + AIR > x &&
        b.y < Math.max(end.y, y) &&
        b.y + b.height > Math.min(end.y, y) &&
        !(b.y <= end.y && b.y + b.height >= end.y),
    );
  right = Math.max(right, ...beside(right, from).map((b) => b.x + b.width + AIR));
  left = Math.min(left, ...beside(left, to).map((b) => b.x - AIR));
  return { y, left, right };
}
/** Boxes grow and get dragged, and then a way that was clear can end up under one. */
export function stillClear(via: readonly Point[], boxes: Bounds[]): boolean {
  for (let i = 0; i + 1 < via.length; i += 2) {
    const [a, b] = [via[i], via[i + 1]];
    if (!a || !b) continue;
    const hit = boxes.some(
      (box) => box.x < b.x && box.x + box.width > a.x && a.y > box.y - 10 && a.y < box.y + box.height + 10,
    );
    if (hit) return false;
  }
  return true;
}
/**
 * The way forward for a wire that would run under a box: past everything in between, on one level.
 * Null when it's fine as it is.
 */
export function laneThrough(from: Point, to: Point, boxes: Bounds[], taken: Lane[]): Lane | null {
  const between = boxes.filter((b) => b.x > from.x && b.x + b.width < to.x);
  const hit = between.some((b) => {
    const share = (b.x + b.width / 2 - from.x) / (to.x - from.x);
    const y = from.y + (to.y - from.y) * share;
    return y > b.y - AIR / 2 && y < b.y + b.height + AIR / 2;
  });
  if (!hit) return null;
  const left = Math.min(...between.map((b) => b.x)) - 14;
  const right = Math.max(...between.map((b) => b.x + b.width)) + 14;
  return { y: freeLevel(left, right, [from, to], between, taken), left, right };
}
