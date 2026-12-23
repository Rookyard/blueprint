/**
 * Remembers where boxes are, for each place in each project. A picture someone has seen stays the
 * way they saw it, and boxes they dragged stay where they put them, also after a restart.
 */
import type { Layout, Point } from './model/layout';
import { arrange, keepArranged } from './model/layout';
import type { Scene } from './model/scene';

interface Kept {
  /** Changes when the person asks for something else to be shown. */
  shape: string;
  layout: Layout;
  scene: Scene;
  result: Arranged;
  /** Boxes were dragged or squeezed in, so a fresh drawing would look different. */
  untidy: boolean;
  settled: boolean;
}
const kept = new Map<string, Kept>();
const storageKey = (project: string) => `blueprint.places.${project}`;
type Moved = Record<string, Record<string, [number, number]>>;

function readMoved(project: string): Moved {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey(project)) ?? '{}');
    return typeof value === 'object' && value !== null ? (value as Moved) : {};
  } catch {
    return {};
  }
}
function writeMoved(project: string, moved: Moved) {
  try {
    localStorage.setItem(storageKey(project), JSON.stringify(moved));
  } catch {
    // Storage can be full or turned off. The boxes stay in place until the app closes.
  }
}

export interface Arranged {
  layout: Layout;
  /** Drawn again from nothing, or only filled in. */
  redrawn: boolean;
  arrived: ReadonlySet<string>;
}
export function layoutFor(
  project: string,
  scene: Scene,
  shape: string,
  anchor?: string | null,
  /** False while the code is still being read. Those drawings aren't worth keeping. */
  settled = true,
): Arranged {
  const id = `${project} ${scene.key}`;
  const before = kept.get(id);
  if (before && before.scene === scene && before.shape === shape) return before.result;
  const old = before?.layout.places;
  const arrived = new Set(old ? scene.boxes.filter((b) => !old.has(b.id)).map((b) => b.id) : []);
  const wires = new Set(before?.scene.wires.map((w) => w.id));
  const newWires = scene.wires.filter((w) => !wires.has(w.id)).length;
  const mostlyNew =
    arrived.size > Math.max(6, scene.boxes.length / 2) || newWires > Math.max(8, scene.wires.length / 2);
  let layout: Layout;
  const redrawn = !before?.settled || before.shape !== shape || mostlyNew;
  if (redrawn) {
    layout = arrange(scene);
    const still = old && anchor && old.get(anchor) && layout.places.has(anchor) ? anchor : scene.center;
    const was = still ? old?.get(still) : undefined;
    const is = still ? layout.places.get(still) : undefined;
    if (was && is) shift(layout, was.x - is.x, was.y - is.y);
    for (const [box, [x, y]] of Object.entries(readMoved(project)[scene.key] ?? {})) {
      if (layout.places.has(box)) move(layout, box, { x, y }, scene);
    }
  } else {
    layout = keepArranged(scene, before.layout);
  }
  const result = { layout, redrawn, arrived };
  const moved = Object.keys(readMoved(project)[scene.key] ?? {}).length > 0;
  const untidy = moved || (!redrawn && (arrived.size > 0 || Boolean(before?.untidy)));
  kept.set(id, { shape, layout, scene, result, untidy, settled });
  return result;
}

/** A wire of a box that was moved by hand runs straight there: its old detour no longer fits. */
function move(layout: Layout, box: string, place: Point, scene: Scene) {
  layout.places.set(box, place);
  for (const wire of scene.wires) if (wire.from === box || wire.to === box) layout.via.delete(wire.id);
}
function shift(layout: Layout, dx: number, dy: number) {
  for (const [id, p] of layout.places) layout.places.set(id, { x: p.x + dx, y: p.y + dy });
  for (const [id, points] of layout.via) {
    layout.via.set(
      id,
      points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
    );
  }
}

/** While dragging: a new layout with one box somewhere else. */
export function dragged(project: string, scene: Scene, box: string, place: Point): Layout | null {
  const entry = kept.get(`${project} ${scene.key}`);
  if (!entry) return null;
  const layout = { ...entry.layout, places: new Map(entry.layout.places), via: new Map(entry.layout.via) };
  move(layout, box, place, scene);
  entry.layout = layout;
  entry.result = { ...entry.result, layout };
  entry.untidy = true;
  return layout;
}
export function rememberMoved(project: string, scene: Scene, box: string) {
  const place = kept.get(`${project} ${scene.key}`)?.layout.places.get(box);
  if (!place) return;
  const moved = readMoved(project);
  moved[scene.key] = { ...moved[scene.key], [box]: [Math.round(place.x), Math.round(place.y)] };
  writeMoved(project, moved);
}

interface Step {
  box: string;
  scene: Scene;
  layout: Layout;
  untidy: boolean;
  /** Where this box had been put by hand before, if it was. */
  mine: [number, number] | undefined;
}
const MOST_STEPS = 50;
const steps = new Map<string, Step[]>();
/** Somebody takes hold of a box. Keeps how it was, for `undoMove`. */
export function startMove(project: string, scene: Scene, box: string) {
  const id = `${project} ${scene.key}`;
  const entry = kept.get(id);
  if (!entry) return;
  const { layout, untidy } = entry;
  const mine = readMoved(project)[scene.key]?.[box];
  steps.set(id, [...(steps.get(id) ?? []), { box, scene, layout, untidy, mine }].slice(-MOST_STEPS));
}
/** Puts the box that was dragged last back where it was. */
export function undoMove(project: string, scene: Scene): { box: string; layout: Layout } | null {
  const id = `${project} ${scene.key}`;
  const entry = kept.get(id);
  const step = steps.get(id)?.pop();
  if (!entry || !step) return null;
  const { box } = step;
  const place = step.layout.places.get(box);
  // It's gone from the code by now. The one before it may still be here.
  if (!place || !entry.layout.places.has(box)) return undoMove(project, scene);
  // The drawing went on in the meantime, so only the box itself goes back.
  if (step.scene !== scene) dragged(project, scene, box, place);
  else {
    entry.layout = step.layout;
    entry.result = { ...entry.result, layout: step.layout };
    entry.untidy = step.untidy;
  }
  const moved = readMoved(project);
  const here = { ...moved[scene.key] };
  if (step.mine) here[box] = step.mine;
  else delete here[box];
  if (Object.keys(here).length > 0) moved[scene.key] = here;
  else delete moved[scene.key];
  writeMoved(project, moved);
  return { box, layout: entry.layout };
}
export const isUntidy = (project: string, scene: Scene): boolean =>
  kept.get(`${project} ${scene.key}`)?.untidy ?? false;
/** Back to the drawing the app would make itself. Gives a way to undo it when boxes were placed by hand. */
export function tidy(project: string, scene: Scene): (() => void) | null {
  const moved = readMoved(project);
  const mine = moved[scene.key];
  delete moved[scene.key];
  writeMoved(project, moved);
  kept.delete(`${project} ${scene.key}`);
  steps.delete(`${project} ${scene.key}`);
  if (!mine) return null;
  return () => {
    writeMoved(project, { ...readMoved(project), [scene.key]: mine });
    kept.delete(`${project} ${scene.key}`);
  };
}
export function forgetArrangements() {
  steps.clear();
  kept.clear();
}
export const layoutNow = (project: string, scene: Scene): Layout | null =>
  kept.get(`${project} ${scene.key}`)?.layout ?? null;
