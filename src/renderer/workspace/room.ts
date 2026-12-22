/** How much fits next to each other. Panels get narrower first, and float over the work when that isn't enough. */
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { RIGHT_WIDTH, useWorkspace, type WorkspaceState } from './store';

export const GAP = 8;
/** Narrower than this and code stops being readable. */
const WORK = 440;
const WORK_SIDE_BY_SIDE = 2 * 300 + GAP;
/** What the work gets before anyone has pulled at the panel beside it. */
const WORK_AT_EASE = 520;
/** How narrow the sides may get to stay beside the work. */
const SIDEBAR_LEAST = 208;
const RIGHT_LEAST = 320;

export interface Room {
  sidebarFloats: boolean;
  rightFloats: boolean;
  /** The right panel only fits by taking from the rest. It's there for whoever asks, and starts put away. */
  tight: boolean;
  /** How wide they are now, which can be less than what the person chose in a bigger window. */
  sidebarWidth: number;
  rightWidth: number;
}
export function fits(width: number, s: Pick<WorkspaceState, 'panes' | 'sidebar' | 'right'>): Room {
  const two = s.panes.length > 1;
  const work = two ? WORK_SIDE_BY_SIDE : WORK;
  const inside = width - 2 * GAP;
  const sidebarLeast = Math.min(s.sidebar.width, SIDEBAR_LEAST);
  const rightLeast = Math.min(s.right.width, RIGHT_LEAST);
  const sidebarFloats = inside < sidebarLeast + GAP + WORK;
  const beside = s.sidebar.open && !sidebarFloats;
  const left = (chosen: number) => (beside ? chosen + GAP : 0);
  const rightFloats = inside < left(sidebarLeast) + work + GAP + rightLeast;
  const atEase = two ? work : WORK_AT_EASE;
  const tight = inside < left(s.sidebar.width) + atEase + GAP + rightLeast;

  const docked = s.right.open && !rightFloats;
  // Until someone pulls at it, the panel leaves the work some air. After that it's as wide as they like.
  const most = inside - left(s.sidebar.width) - GAP - (s.right.width === RIGHT_WIDTH ? atEase : work);
  const rightWidth = docked ? Math.max(rightLeast, Math.min(s.right.width, most)) : s.right.width;
  const rest = inside - work - GAP - (docked ? GAP + rightWidth : 0);
  const sidebarWidth = beside ? Math.max(sidebarLeast, Math.min(s.sidebar.width, rest)) : s.sidebar.width;
  return { sidebarFloats, rightFloats, tight, sidebarWidth, rightWidth };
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

  /** The right panel remembers what it made way for, so it comes back when that is over. */
  const putAway = useRef<{ sidebar: boolean; right: 'tight' | 'floats' | null }>({
    sidebar: false,
    right: null,
  });
  const { sidebarFloats, rightFloats, tight } = room;
  useLayoutEffect(() => {
    const s = useWorkspace.getState();
    if (tight && s.right.open) {
      putAway.current.right = 'tight';
      useWorkspace.setState({ right: { ...s.right, open: false } });
    } else if (!tight && putAway.current.right) {
      putAway.current.right = null;
      useWorkspace.setState({ right: { ...s.right, open: true } });
    }
  }, [tight]);
  // Someone asked for the panel in a tight window, and now it wouldn't even fit beside the work.
  useLayoutEffect(() => {
    const s = useWorkspace.getState();
    if (rightFloats && s.right.open) {
      putAway.current.right = 'floats';
      useWorkspace.setState({ right: { ...s.right, open: false } });
    } else if (!rightFloats && putAway.current.right === 'floats') {
      putAway.current.right = null;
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
