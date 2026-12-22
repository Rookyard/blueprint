/** The town on the horizon. Every project is a building. */
import { type Dots, type Ink, seeded } from './dots';

export interface TownProject {
  id: string;
  name: string;
  files: number;
  /** Agents are working in it: its windows blink on and off. */
  busy?: boolean;
}
export interface Building {
  project: TownProject | null;
  x: number;
  width: number;
  height: number;
  shape: 'gable' | 'flat' | 'tower' | 'shed' | 'tank';
  windows: Array<{ x: number; y: number; lit: number }>;
  chimney: boolean;
}

/** Lays out the buildings left to right, in dots, with room for a wire pole between them. */
export function planTown(projects: TownProject[], width: number, scale: number): Building[] {
  const buildings: Building[] = [];
  const shapes: Building['shape'][] = ['gable', 'flat', 'tower', 'shed', 'tank'];
  const make = (project: TownProject | null, seed: string, x: number): Building => {
    const random = seeded(seed);
    const size = project ? Math.min(1, Math.log10(Math.max(3, project.files)) / 4) : random() * 0.35;
    const shape = shapes[Math.floor(random() * (project ? 5 : 4))] ?? 'gable';
    const w = Math.round(scale * (shape === 'tower' ? 9 : shape === 'tank' ? 11 : 14 + random() * 10));
    const h = Math.round(scale * (10 + size * 34 + random() * 6 + (shape === 'tower' ? 14 : 0)));
    const windows: Building['windows'] = [];
    const step = Math.max(4, Math.round(4 * scale));
    if (shape !== 'tank') {
      for (let wy = step; wy < h - step; wy += step + 1) {
        for (let wx = step - 1; wx < w - 2; wx += step) windows.push({ x: wx, y: wy, lit: random() });
      }
    }
    return { project, x, width: w, height: h, shape, windows, chimney: shape === 'gable' && random() > 0.4 };
  };
  const spread = projects.slice(0, 9);
  const middle: Building[] = [];
  let x = 0;
  for (const project of spread) {
    const b = make(project, project.id, x);
    middle.push(b);
    x += b.width + Math.round(scale * 9);
  }
  const offset = Math.round((width - x) / 2);
  for (const b of middle) b.x += offset;
  // Quiet houses fill the edges, so the town never looks empty.
  let left = (middle[0]?.x ?? width / 2) - Math.round(scale * 16);
  for (let i = 0; left > 0; i++) {
    const b = make(null, `left${i}`, 0);
    left -= b.width;
    b.x = left;
    buildings.unshift(b);
    left -= Math.round(scale * (7 + (i % 3) * 9));
  }
  const last = middle.at(-1);
  let right = (last ? last.x + last.width : width / 2) + Math.round(scale * 16);
  const rightSide: Building[] = [];
  for (let i = 0; right < width; i++) {
    const b = make(null, `right${i}`, right);
    rightSide.push(b);
    right += b.width + Math.round(scale * (7 + (i % 4) * 8));
  }
  return [...buildings, ...middle, ...rightSide];
}

export interface TownInks {
  town: Ink;
  window: Ink;
  ground: Ink;
}

export function drawBuilding(
  dots: Dots,
  b: Building,
  ground: number,
  inks: TownInks,
  time: number,
  rise: number,
  hovered: boolean,
  litShare: number,
) {
  const h = Math.round(b.height * rise);
  if (h <= 0) return;
  const top = ground - h;
  const { x, width: w } = b;
  if (b.shape === 'tank') {
    const legs = Math.round(h * 0.45);
    dots.rect(x, top, w, h - legs, inks.town);
    dots.rect(x + 1, top - 2, w - 2, 2, inks.town);
    dots.rect(x + 1, ground - legs, 1, legs, inks.town);
    dots.rect(x + w - 2, ground - legs, 1, legs, inks.town);
    dots.line(x + 1, ground, x + w - 2, ground - legs, inks.town);
  } else {
    dots.rect(x, top, w, h, inks.town);
  }
  if (b.shape === 'gable') {
    const roof = Math.round(w / 3);
    for (let i = 0; i < roof; i++)
      dots.rect(x + (i * w) / (2 * roof), top - i, w - (i * w) / roof, 1, inks.town);
  } else if (b.shape === 'shed') {
    for (let i = 0; i < w; i++) dots.rect(x + i, top - Math.round((i / w) * 5), 1, 6, inks.town);
  } else if (b.shape === 'flat') {
    dots.rect(x - 1, top - 1, w + 2, 2, inks.town);
  } else if (b.shape === 'tower') {
    dots.rect(x + Math.floor(w / 2), top - 7, 1, 7, inks.town);
    dots.rect(x + 1, top - 2, w - 2, 2, inks.town);
  }
  if (b.chimney)
    dots.rect(
      x + w - Math.max(4, Math.round(w / 4)),
      top - Math.round(w / 3),
      2,
      Math.round(w / 3),
      inks.town,
    );
  for (const [index, win] of b.windows.entries()) {
    if (win.y > h - 2) continue;
    const blink = b.project?.busy && Math.floor(time / 420 + index * 1.7) % 5 < 2;
    const lit = hovered || blink || win.lit < litShare;
    if (lit) dots.rect(x + win.x, top + win.y, 2, 2, inks.window);
  }
}
