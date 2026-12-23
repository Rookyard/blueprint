import { type KeyboardEvent, type PointerEvent, useRef } from 'react';
import css from './Splitter.module.css';

/** The edge between two panels. Drag it, or focus it and use the arrow keys. Two clicks give the usual size. */
export function Splitter({
  axis,
  size,
  min,
  max,
  grows,
  usual,
  onResize,
  label,
}: {
  /** `x` moves left and right. */
  axis: 'x' | 'y';
  size: number;
  min: number;
  max: number;
  /** Which way makes the panel bigger. */
  grows: 'forward' | 'backward';
  /** The size it has before anyone drags it. */
  usual: number;
  onResize: (size: number) => void;
  label: string;
}) {
  const start = useRef<{ at: number; size: number } | null>(null);
  const sign = grows === 'forward' ? 1 : -1;
  const clamp = (n: number) => Math.round(Math.max(min, Math.min(max, n)));
  // The pointer moves in screen pixels, sizes are before the interface scale.
  const point = (e: PointerEvent) =>
    (axis === 'x' ? e.clientX : e.clientY) / (e.currentTarget.currentCSSZoom || 1);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -16, ArrowUp: -16, ArrowRight: 16, ArrowDown: 16 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    onResize(clamp(size + step * sign));
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: an hr can't be dragged or hold a value
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-valuenow={size}
      aria-valuemin={min}
      aria-valuemax={max}
      className={css[axis]}
      onKeyDown={onKeyDown}
      onDoubleClick={() => onResize(clamp(usual))}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { at: point(e), size };
      }}
      onPointerMove={(e) => {
        if (start.current) onResize(clamp(start.current.size + (point(e) - start.current.at) * sign));
      }}
      onPointerUp={() => {
        start.current = null;
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
    />
  );
}
