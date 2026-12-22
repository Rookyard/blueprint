/** How much fits next to each other. When it gets tight, side panels float over the work instead. */
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { useWorkspace, type WorkspaceState } from './store';

export const GAP = 8;
/** Narrower than this and code stops being readable. */
const WORK = 440;
const WORK_SIDE_BY_SIDE = 2 * 300 + GAP;

export interface Room {
  sidebarFloats: boolean;
  rightFloats: boolean;
}
export function fits(width: number, s: Pick<WorkspaceState, 'panes' | 'sidebar' | 'right'>): Room {
  const work = s.panes.length > 1 ? WORK_SIDE_BY_SIDE : WORK;
  const inside = width - 2 * GAP;
  const sidebarFloats = inside < s.sidebar.width + GAP + WORK;
  const left = sidebarFloats || !s.sidebar.open ? 0 : s.sidebar.width + GAP;
  return { sidebarFloats, rightFloats: inside < left + work + GAP + s.right.width };
}

/**
 * Watches the window's size. A panel that stops fitting is put away rather than dropped on top of
 * the work, and it comes back when there's room again.
 */
export function useRoom(body: RefObject<HTMLElement | null>): Room {
  const [width, setWidth] = useState(() => (typeof innerWidth === 'number' ? innerWidth : 1440));
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth || innerWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [body]);

  const panes = useWorkspace((s) => s.panes);
  const sidebar = useWorkspace((s) => s.sidebar);
  const right = useWorkspace((s) => s.right);
  const room = fits(width, { panes, sidebar, right });

  const putAway = useRef({ sidebar: false, right: false });
  const { sidebarFloats, rightFloats } = room;
  useLayoutEffect(() => {
    const s = useWorkspace.getState();
    if (rightFloats && s.right.open) {
      putAway.current.right = true;
      useWorkspace.setState({ right: { ...s.right, open: false } });
    } else if (!rightFloats && putAway.current.right) {
      putAway.current.right = false;
      useWorkspace.setState({ right: { ...s.right, open: true } });
    }
  }, [rightFloats]);
  useLayoutEffect(() => {
    const s = useWorkspace.getState();
    if (sidebarFloats && s.sidebar.open) {
      putAway.current.sidebar = true;
      useWorkspace.setState({ sidebar: { ...s.sidebar, open: false } });
    } else if (!sidebarFloats && putAway.current.sidebar) {
      putAway.current.sidebar = false;
      useWorkspace.setState({ sidebar: { ...s.sidebar, open: true } });
    }
  }, [sidebarFloats]);
  return room;
}
