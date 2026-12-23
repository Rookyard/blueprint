/**
 * Where boxes go in the picture of one change: the functions it touches in the order they call each other,
 * with a few of the boxes right next to them, so it's clear where in the program the change is.
 */
import type { SymbolId } from '../../../../shared';
import { nameOfSymbol } from '../../../../shared';
import type { Atlas } from './atlas';

export const TOUCHED_ROW = 26;
const GAP_Y = 8;
const LETTER = 6.95;
/** What's in a box beside its name: a tile, or a sign on both sides. */
const AROUND = 30;
const AROUND_TOUCHED = 55;
const NARROWEST = 78;
const WIDEST = 186;

export interface TouchedBox {
  id: SymbolId;
  /** Part of the change, and not only next to it. */
  touched: boolean;
  column: number;
  x: number;
  y: number;
  width: number;
}
export interface TouchedPicture {
  boxes: TouchedBox[];
  wires: Array<{ id: string; from: TouchedBox; to: TouchedBox }>;
  height: number;
  /** Touched functions there was no room for. */
  left: SymbolId[];
}

export function touchedPicture(
  atlas: Atlas,
  touched: readonly SymbolId[],
  width: number,
  mostRows = 5,
): TouchedPicture {
  const known = [...new Set(touched)].filter((id) => atlas.box(id));
  const inside = new Set(known);
  if (known.length === 0) return { boxes: [], wires: [], height: 0, left: [] };

  // A function sits one column to the right of the last one that uses it.
  const columnOf = new Map<SymbolId, number>();
  const reach = (id: SymbolId, way: Set<SymbolId>): number => {
    const done = columnOf.get(id);
    if (done !== undefined) return done;
    way.add(id);
    let column = 0;
    for (const { from } of atlas.usersOf(id)) {
      if (inside.has(from) && !way.has(from)) column = Math.max(column, reach(from, way) + 1);
    }
    way.delete(id);
    columnOf.set(id, column);
    return column;
  };
  for (const id of known) reach(id, new Set());

  // The neighbours that touch the most of it say the most about where it is.
  const beside = (side: 'users' | 'uses') => {
    const found = new Map<SymbolId, number[]>();
    for (const id of known) {
      for (const link of side === 'users' ? atlas.usersOf(id) : atlas.usedIn(id)) {
        const other = side === 'users' ? link.from : link.to;
        if (inside.has(other) || !atlas.box(other)) continue;
        found.set(other, [...(found.get(other) ?? []), columnOf.get(id) ?? 0]);
      }
    }
    return [...found].sort((a, b) => b[1].length - a[1].length).slice(0, 4);
  };
  for (const [id, at] of beside('users')) columnOf.set(id, Math.min(...at) - 1);
  for (const [id, at] of beside('uses')) if (!columnOf.has(id)) columnOf.set(id, Math.max(...at) + 1);

  const columns = new Map<number, SymbolId[]>();
  for (const [id, column] of columnOf) columns.set(column, [...(columns.get(column) ?? []), id]);
  const gap = width < 520 ? 30 : 48;
  let shown = [...columns.keys()].sort((a, b) => a - b);
  const only = (column: number | undefined) =>
    column !== undefined && !(columns.get(column) ?? []).some((id) => inside.has(id));
  // Too narrow: neighbours leave first, then the functions furthest to the right.
  const most = Math.max(1, Math.floor((width + gap) / (NARROWEST + gap)));
  while (shown.length > most) {
    shown = only(shown[0]) ? shown.slice(1) : shown.slice(0, -1);
  }

  const rows = new Map<number, SymbolId[]>();
  for (const column of shown) {
    const all = columns.get(column) ?? [];
    const first = [...all.filter((id) => inside.has(id)), ...all.filter((id) => !inside.has(id))];
    rows.set(column, first.slice(0, mostRows));
  }
  // Boxes come to stand at the height of what they're tied to on their left, so wires cross less.
  const level = new Map<SymbolId, number>();
  shown.forEach((column, index) => {
    const list = rows.get(column) ?? [];
    if (index > 0) {
      const pull = (id: SymbolId) => {
        const at = atlas.usersOf(id).flatMap(({ from }) => level.get(from) ?? []);
        return at.length > 0 ? at.reduce((a, b) => a + b, 0) / at.length : list.indexOf(id);
      };
      const wish = new Map(list.map((id) => [id, pull(id)]));
      list.sort((a, b) => (wish.get(a) ?? 0) - (wish.get(b) ?? 0));
    }
    list.forEach((id, i) => void level.set(id, i - (list.length - 1) / 2));
  });

  const wish = shown.map((column) =>
    Math.min(
      WIDEST,
      Math.max(
        NARROWEST,
        ...(rows.get(column) ?? []).map(
          (id) =>
            (atlas.box(id)?.name ?? nameOfSymbol(id)).length * LETTER +
            (inside.has(id) ? AROUND_TOUCHED : AROUND),
        ),
      ),
    ),
  );
  const room = width - gap * (shown.length - 1);
  let widest = Math.max(...wish);
  while (widest > 40 && wish.reduce((sum, w) => sum + Math.min(w, widest), 0) > room) widest--;
  const widths = wish.map((w) => Math.floor(Math.min(w, widest)));
  const used = widths.reduce((a, b) => a + b, 0);
  const between = shown.length > 1 ? Math.min((width - used) / (shown.length - 1), 92) : 0;

  const tallest = Math.max(...shown.map((column) => rows.get(column)?.length ?? 0));
  const height = tallest * TOUCHED_ROW + (tallest - 1) * GAP_Y;
  const boxes = new Map<SymbolId, TouchedBox>();
  let x = 0;
  shown.forEach((column, index) => {
    const list = rows.get(column) ?? [];
    const top = (height - (list.length * TOUCHED_ROW + (list.length - 1) * GAP_Y)) / 2;
    list.forEach((id, i) => {
      boxes.set(id, {
        id,
        touched: inside.has(id),
        column,
        x: Math.round(x),
        y: top + i * (TOUCHED_ROW + GAP_Y),
        width: widths[index] ?? NARROWEST,
      });
    });
    x += (widths[index] ?? 0) + between;
  });
  const wires: TouchedPicture['wires'] = [];
  for (const from of boxes.values()) {
    for (const link of atlas.usedIn(from.id)) {
      const to = boxes.get(link.to);
      if (to && to.column > from.column && (from.touched || to.touched))
        wires.push({ id: link.id, from, to });
    }
  }
  return {
    boxes: [...boxes.values()],
    wires,
    height,
    left: known.filter((id) => !boxes.has(id)),
  };
}
