/** Marks from other features, placed on the boxes and wires of the sheet that's showing. */
import { useMemo, useRef } from 'react';
import { nameOfSymbol, pathOfSymbol, type SymbolId } from '../../../shared';
import { placesOf } from './live';
import { type BlueprintMarks, useMarks } from './marks';
import type { Atlas } from './model/atlas';
import type { Scene } from './model/scene';

export interface BoxMark {
  look: 'here' | 'way' | 'point';
  color: string;
  says?: string;
}
export interface WireMark {
  color: string;
  /** The program came back over it, out of the call. */
  back?: boolean;
  /** Which of the new ones it is, so they light up one after the other. */
  turn: number;
}
export interface Marked {
  boxes: ReadonlyMap<string, BoxMark[]>;
  rows: ReadonlyMap<string, BoxMark[]>;
  wires: ReadonlyMap<string, WireMark>;
}
const LOUD = { here: 2, way: 1, point: 0 };

export function placeMarks(
  scene: Pick<Scene, 'boxes' | 'wires'>,
  atlas: Atlas,
  from: Record<string, BlueprintMarks>,
): Marked {
  const boxes = new Map<string, BoxMark[]>();
  const rows = new Map<string, BoxMark[]>();
  const wires = new Map<string, WireMark>();
  const here = new Map(scene.boxes.map((b) => [b.id, b] as const));
  const around = (id: SymbolId) => placesOf({ symbolId: id }, pathOfSymbol(id), atlas);
  const showing = (id: SymbolId) => around(id).find((place) => here.has(place));
  /** One edge for each box, the loudest, and one dot. */
  const put = (into: Map<string, BoxMark[]>, id: string, mark: BoxMark) => {
    const old = into.get(id) ?? [];
    const same = old.find((m) => (m.look === 'point') === (mark.look === 'point'));
    if (same && LOUD[same.look] >= LOUD[mark.look]) return;
    into.set(id, [...old.filter((m) => m !== same), mark]);
  };
  for (const marks of Object.values(from)) {
    for (const [id, { color, label, look = 'here' }] of Object.entries(marks.boxes)) {
      const box = showing(id);
      if (!box) continue;
      const says = label && (box === id ? label : `${label} in ${nameOfSymbol(id)}`);
      put(boxes, box, { look, color, ...(says ? { says } : {}) });
      const inside = here.get(box)?.rows ?? [];
      const row = around(id).find((place) => inside.some((r) => r.id === place));
      if (row) put(rows, row, { look, color, ...(label ? { says: label } : {}) });
    }
    for (const { from: a, to: b, color } of marks.wires) {
      const [start, end] = [showing(a), showing(b)];
      if (!start || !end || start === end) continue;
      const between = (one: string, other: string) => {
        const all = scene.wires.filter((w) => w.from === one && w.to === other);
        return all.find((w) => w.links.some((l) => l.from === a && l.to === b)) ?? all[0];
      };
      const there = between(start, end);
      const wire = there ?? between(end, start);
      if (wire && !wires.has(wire.id))
        wires.set(wire.id, { color, ...(there ? {} : { back: true }), turn: 0 });
    }
  }
  return { boxes, rows, wires };
}

export function useMarked(scene: Scene, atlas: Atlas): Marked {
  const from = useMarks((s) => s.from);
  const before = useRef<{ says: string; marked: Marked } | null>(null);
  return useMemo(() => {
    const next = placeMarks(scene, atlas, from);
    const old = before.current?.marked.wires;
    let turn = 0;
    const wires = new Map(
      [...next.wires].map(([id, mark]) => {
        const lit = old?.get(id);
        // One that's lit already stays as it is. Only the new part of the way runs.
        return [id, { ...mark, turn: lit ? lit.turn : turn++ }] as const;
      }),
    );
    const marked = { ...next, wires };
    // Nothing draws again when nothing changed, which is most of the time.
    const says = JSON.stringify([[...marked.boxes], [...marked.rows], [...wires]]);
    if (before.current?.says !== says) before.current = { says, marked };
    return before.current.marked;
  }, [scene, atlas, from]);
}
