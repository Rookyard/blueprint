import { PRODUCT } from '../../shared';
import { MARK, markPath, SMALL_MARK } from './mark';

/**
 * The mark in the color of the text around it. It takes the biggest whole step that fits `size`, with
 * even space around it, so its edges are sharp at 16, 18, 24 or any other size.
 */
export function Logo({ size = 24, title }: { size?: number; title?: boolean }) {
  const steps = [SMALL_MARK, MARK].map((mark) => {
    const step = Math.floor(size / mark.grid);
    return { mark, step, fills: step * mark.grid };
  });
  const best = steps.reduce((a, b) => (b.fills >= a.fills ? b : a));
  // Under 16 there is no whole step left, so it just gets smaller.
  const step = best.step || size / SMALL_MARK.grid;
  const mark = best.step ? best.mark : SMALL_MARK;
  const space = Math.floor((size - step * mark.grid) / 2) / step;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`${-space} ${-space} ${size / step} ${size / step}`}
      fill="currentColor"
      role={title ? 'img' : undefined}
      aria-label={title ? PRODUCT.name : undefined}
      aria-hidden={title ? undefined : true}
    >
      <path d={markPath(mark)} />
    </svg>
  );
}
