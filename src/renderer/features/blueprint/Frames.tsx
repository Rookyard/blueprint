/** A frame around a few boxes, with a title someone wrote. Drag the title and the boxes come along. */
import { X } from '@phosphor-icons/react';
import { useViewport, ViewportPortal } from '@xyflow/react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { newId } from '../../../shared';
import { cx, toast } from '../../ui';
import css from './Frames.module.css';
import type { Layout, Point } from './model/layout';

export interface Frame {
  id: string;
  title: string;
  boxes: string[];
}
/** Frames by project and place: `kettle file src/App.tsx`. */
type Saved = Record<string, Frame[]>;
const KEY = 'blueprint.frames';

function read(): Saved {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return typeof value === 'object' && value !== null ? (value as Saved) : {};
  } catch {
    return {};
  }
}
export const useFrames = create<{ saved: Saved; editing: string | null }>(() => ({
  saved: read(),
  editing: null,
}));
function change(place: string, edit: (frames: Frame[]) => Frame[]) {
  const { saved } = useFrames.getState();
  const next = { ...saved, [place]: edit(saved[place] ?? []) };
  if (next[place]?.length === 0) delete next[place];
  useFrames.setState({ saved: next });
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage can be full or turned off. The frame stays until the app closes.
  }
}
export function addFrame(place: string, boxes: string[]) {
  const id = newId('frame');
  change(place, (frames) => [...frames, { id, title: '', boxes }]);
  useFrames.setState({ editing: id });
}
const none: Frame[] = [];

interface Props {
  place: string;
  layout: Layout;
  onMove: (to: Array<[id: string, place: Point]>, done: boolean) => void;
}
const PAD = 24;
const TITLE = 34;

export function Frames({ place, layout, onMove }: Props) {
  const frames = useFrames((s) => s.saved[place] ?? none);
  if (frames.length === 0) return null;
  return (
    <ViewportPortal>
      {frames.map((frame) => (
        <FrameView key={frame.id} frame={frame} place={place} layout={layout} onMove={onMove} />
      ))}
    </ViewportPortal>
  );
}

function FrameView({ frame, place, layout, onMove }: Props & { frame: Frame }) {
  const editing = useFrames((s) => s.editing === frame.id);
  const { zoom } = useViewport();
  const [title, setTitle] = useState(frame.title);
  const input = useRef<HTMLInputElement>(null);
  const grab = useRef<{ x: number; y: number; from: Array<[string, Point]> } | null>(null);
  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  const inside = frame.boxes.flatMap((id): Array<[string, Point & { width: number; height: number }]> => {
    const at = layout.places.get(id);
    const size = layout.sizes.get(id);
    return at && size ? [[id, { ...at, ...size }]] : [];
  });
  if (inside.length === 0) return null;
  const left = Math.min(...inside.map(([, b]) => b.x)) - PAD;
  const top = Math.min(...inside.map(([, b]) => b.y)) - PAD - TITLE;
  const right = Math.max(...inside.map(([, b]) => b.x + b.width)) + PAD;
  const bottom = Math.max(...inside.map(([, b]) => b.y + b.height)) + PAD;

  const save = () => {
    const words = title.trim();
    change(place, (all) => all.map((f) => (f.id === frame.id ? { ...f, title: words } : f)));
    if (editing) useFrames.setState({ editing: null });
  };
  const moved = (e: PointerEvent) => {
    const start = grab.current;
    if (!start) return null;
    const dx = (e.clientX - start.x) / zoom;
    const dy = (e.clientY - start.y) / zoom;
    return start.from.map(([id, p]): [string, Point] => [id, { x: p.x + dx, y: p.y + dy }]);
  };
  return (
    <div
      className={css.frame}
      style={{ transform: `translate(${left}px, ${top}px)`, width: right - left, height: bottom - top }}
    >
      <div
        // `nopan` keeps the paper still while the frame moves.
        className={cx(css.title, 'nopan')}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('input, button')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          grab.current = {
            x: e.clientX,
            y: e.clientY,
            from: inside.map(([id, b]) => [id, { x: b.x, y: b.y }]),
          };
        }}
        onPointerMove={(e) => {
          const to = moved(e);
          if (to) onMove(to, false);
        }}
        onPointerUp={(e) => {
          const to = moved(e);
          grab.current = null;
          if (to) onMove(to, true);
        }}
      >
        {editing ? (
          <input
            ref={input}
            className="voice"
            aria-label="Title of the frame"
            placeholder="What are these?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' || e.key === 'Escape') save();
            }}
          />
        ) : (
          <button
            type="button"
            className="voice"
            title="Double-click to rename, drag beside it to move"
            onDoubleClick={() => useFrames.setState({ editing: frame.id })}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.stopPropagation();
              e.preventDefault();
              useFrames.setState({ editing: frame.id });
            }}
          >
            {frame.title || 'Untitled'}
          </button>
        )}
        <button
          type="button"
          className={css.remove}
          aria-label="Remove this frame"
          onClick={() => {
            change(place, (all) => all.filter((f) => f.id !== frame.id));
            toast('Frame removed.', {
              action: { label: 'Undo', run: () => change(place, (all) => [...all, frame]) },
            });
          }}
        >
          <X size={13} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
