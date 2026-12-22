/** Dragging a tab: up and down its list, to the other side's list, or onto the work itself. */
import { type PointerEvent as ReactPointerEvent, useRef } from 'react';
import { create } from 'zustand';
import { moveTab, useWorkspace } from './store';

export type Drop =
  | { kind: 'list'; paneId: string; index: number; line: { x: number; y: number; width: number } }
  | { kind: 'side'; side: 'left' | 'right' };
interface DragState {
  /** Null when nothing is being dragged. */
  id: string | null;
  x: number;
  y: number;
  drop: Drop | null;
}
export const useDrag = create<DragState>(() => ({ id: null, x: 0, y: 0, drop: null }));

/** What the rows look like to someone dragging: where each one is, and whose it is. */
export interface RowBox {
  id: string;
  paneId: string;
  top: number;
  bottom: number;
}
/** The gap between rows nearest to the pointer. */
export function gapAt(rows: RowBox[], y: number): { paneId: string; index: number; y: number } | null {
  let best: { paneId: string; index: number; y: number; far: number } | null = null;
  const counts = new Map<string, number>();
  for (const row of rows) {
    const index = counts.get(row.paneId) ?? 0;
    counts.set(row.paneId, index + 1);
    for (const [edge, at] of [
      [row.top, index],
      [row.bottom, index + 1],
    ] as const) {
      const far = Math.abs(edge - y);
      // On a tie the upper row wins, so a gap inside a side never belongs to the next one.
      if (!best || far < best.far) best = { paneId: row.paneId, index: at, y: edge, far };
    }
  }
  return best && { paneId: best.paneId, index: best.index, y: best.y };
}

function dropAt(id: string, x: number, y: number): Drop | null {
  const { panes, split } = useWorkspace.getState();
  const from = panes.find((p) => p.tabs.includes(id));
  const list = document.querySelector('[data-tab-list]');
  const area = list?.getBoundingClientRect();
  if (
    list &&
    area &&
    x > area.left - 12 &&
    x < area.right + 12 &&
    y > area.top - 14 &&
    y < area.bottom + 24
  ) {
    const rows = [...list.querySelectorAll<HTMLElement>('[data-tab]')].map((row): RowBox => {
      const box = row.getBoundingClientRect();
      return { id: row.dataset.tab ?? '', paneId: row.dataset.pane ?? '', top: box.top, bottom: box.bottom };
    });
    const gap = gapAt(rows, y);
    return (
      gap && {
        kind: 'list',
        paneId: gap.paneId,
        index: gap.index,
        line: { x: area.left, y: Math.max(area.top, Math.min(area.bottom, gap.y)), width: area.width },
      }
    );
  }
  const stage = document.querySelector('[data-stage]')?.getBoundingClientRect();
  if (!stage || x < stage.left || x > stage.right || y < stage.top || y > stage.bottom) return null;
  const share = panes.length > 1 ? split : 0.5;
  const side = x < stage.left + stage.width * share ? 'left' : 'right';
  if (panes.length > 1) return panes[side === 'left' ? 0 : 1] === from ? null : { kind: 'side', side };
  // The only tab there is has nobody to stand beside.
  return (from?.tabs.length ?? 0) > 1 ? { kind: 'side', side } : null;
}

const FAR_ENOUGH = 5;
/** Handlers for a row in the tab list. */
export function useTabDrag(id: string) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);
  const stop = useRef<(() => void) | null>(null);

  const onPointerDown = (e: ReactPointerEvent) => {
    moved.current = false;
    if (e.button !== 0 || (e.target as Element).closest('[data-no-drag]')) return;
    start.current = { x: e.clientX, y: e.clientY };
    let frame = 0;
    const end = (drop: boolean) => {
      cancelAnimationFrame(frame);
      stop.current?.();
      stop.current = null;
      const drag = useDrag.getState();
      useDrag.setState({ id: null, drop: null });
      if (!drop || drag.id !== id || !drag.drop) return;
      if (drag.drop.kind === 'list') moveTab(id, drag.drop.paneId, drag.drop.index);
      else moveTab(id, { beside: drag.drop.side });
    };
    const move = (event: PointerEvent) => {
      const from = start.current;
      if (!from) return;
      const { clientX: x, clientY: y } = event;
      if (!moved.current && Math.hypot(x - from.x, y - from.y) < FAR_ENOUGH) return;
      moved.current = true;
      cancelAnimationFrame(frame);
      const look = () => {
        useDrag.setState({ id, x, y, drop: dropAt(id, x, y) });
        // Near the top or bottom of a long list, scroll on.
        const list = document.querySelector('[data-tab-list]');
        const area = list?.getBoundingClientRect();
        if (!list || !area || x > area.right + 12) return;
        const push = y < area.top + 18 ? -6 : y > area.bottom - 18 ? 6 : 0;
        const before = list.scrollTop;
        list.scrollTop += push;
        if (list.scrollTop !== before) frame = requestAnimationFrame(look);
      };
      look();
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !moved.current) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', cancel);
    addEventListener('blur', cancel);
    addEventListener('keydown', key, { capture: true });
    stop.current = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', cancel);
      removeEventListener('blur', cancel);
      removeEventListener('keydown', key, { capture: true });
    };
  };
  /** True when the click that just came in was really the end of a drag. */
  const wasDrag = () => {
    const was = moved.current;
    moved.current = false;
    return was;
  };
  return { onPointerDown, wasDrag };
}
