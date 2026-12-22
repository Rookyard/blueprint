/** Where boxes go in the small blueprint: columns by step, as many as fit, the middle one in the middle. */
import type { SymbolId } from '../../../../shared';
import { nameOfSymbol } from '../../../../shared';
import type { Atlas } from './atlas';

export const MINI_ROW = 26;
const GAP_Y = 7;
const NARROWEST = 84;
const WIDEST = 190;
const MOST_ROWS = 7;
/** One character of a name at the size used here. */
const LETTER = 6.95;

export interface MiniBox {
  id: SymbolId;
  x: number;
  y: number;
  width: number;
  /** Steps from the middle: negative uses it, positive is used by it. */
  step: number;
}
export interface MiniMore {
  x: number;
  y: number;
  width: number;
  count: number;
}
export interface Mini {
  boxes: MiniBox[];
  more: MiniMore[];
  wires: Array<{ id: string; from: MiniBox; to: MiniBox }>;
  height: number;
}

export function miniLayout(atlas: Atlas, center: SymbolId, reach: number, width: number): Mini {
  const seen = new Set<SymbolId>([center]);
  const columns = new Map<number, { ids: SymbolId[]; hidden: number }>([[0, { ids: [center], hidden: 0 }]]);
  for (const side of [1, -1]) {
    for (let step = 1; step <= reach; step++) {
      const from = columns.get(side * (step - 1))?.ids ?? [];
      const all: SymbolId[] = [];
      for (const id of from) {
        const links = side === 1 ? atlas.usedIn(id) : atlas.usersOf(id);
        for (const l of links) {
          const next = side === 1 ? l.to : l.from;
          if (seen.has(next) || !atlas.box(next)) continue;
          seen.add(next);
          all.push(next);
        }
      }
      if (all.length === 0) break;
      const most = all.length > MOST_ROWS ? MOST_ROWS - 1 : MOST_ROWS;
      columns.set(side * step, { ids: all.slice(0, most), hidden: all.length - Math.min(all.length, most) });
    }
  }
  const gap = width < 420 ? 26 : 44;
  const fits = Math.max(1, Math.floor((width + gap) / (NARROWEST + gap)));
  let steps = [...columns.keys()].sort((a, b) => a - b);
  // Too narrow: the furthest columns go first, callers before calls.
  while (steps.length > fits && steps.length > 1) {
    const first = Math.abs(steps[0] ?? 0);
    const last = Math.abs(steps.at(-1) ?? 0);
    steps = first >= last ? steps.slice(1) : steps.slice(0, -1);
  }
  // Each column is as wide as its longest name, and they shrink together when that's too much.
  const wish = steps.map((step) => {
    const names = columns.get(step)?.ids.map((id) => (atlas.box(id)?.name ?? nameOfSymbol(id)).length) ?? [];
    return Math.min(WIDEST, Math.max(56, ...names.map((n) => n * LETTER + (step === 0 ? 40 : 32))));
  });
  const room = width - gap * (steps.length - 1);
  const total = wish.reduce((a, b) => a + b, 0);
  const widths = total > room ? shrink(wish, room) : wish;
  const used = widths.reduce((a, b) => a + b, 0);
  const between = steps.length > 1 ? Math.min((width - used) / (steps.length - 1), gap * 2.4) : 0;
  const left = (width - used - between * (steps.length - 1)) / 2;
  const lefts = widths.map((_, i) => left + widths.slice(0, i).reduce((a, b) => a + b + between, 0));

  const rows = (step: number) => {
    const column = columns.get(step);
    return (column?.ids.length ?? 0) + (column?.hidden ? 1 : 0);
  };
  const tallOf = (count: number) => count * MINI_ROW + (count - 1) * GAP_Y;
  const height = Math.max(MINI_ROW, ...steps.map((s) => tallOf(rows(s))));
  const boxes = new Map<SymbolId, MiniBox>();
  const more: MiniMore[] = [];
  steps.forEach((step, index) => {
    const column = columns.get(step);
    if (!column) return;
    const x = Math.round(lefts[index] ?? 0);
    const wide = Math.floor(widths[index] ?? NARROWEST);
    const top = (height - tallOf(rows(step))) / 2;
    column.ids.forEach((id, i) => {
      boxes.set(id, { id, x, y: top + i * (MINI_ROW + GAP_Y), width: wide, step });
    });
    if (column.hidden) {
      more.push({ x, y: top + column.ids.length * (MINI_ROW + GAP_Y), width: wide, count: column.hidden });
    }
  });
  const wires: Mini['wires'] = [];
  for (const from of boxes.values()) {
    for (const link of atlas.usedIn(from.id)) {
      const to = boxes.get(link.to);
      if (to && to.step === from.step + 1) wires.push({ id: link.id, from, to });
    }
  }
  return { boxes: [...boxes.values()], more, wires, height };
}

/** Takes from the widest first, so short names stay whole. */
function shrink(widths: number[], room: number): number[] {
  let most = Math.max(...widths);
  while (most > 40 && widths.reduce((sum, w) => sum + Math.min(w, most), 0) > room) most -= 1;
  return widths.map((w) => Math.min(w, most));
}
