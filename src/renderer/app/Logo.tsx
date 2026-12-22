import { PRODUCT } from '../../shared';
import { MARK, markPath, SMALL_MARK } from './mark';

/** The mark in the color of the text around it. Sharpest at 16, 24, 32, 48 and so on. */
export function Logo({ size = 24, title }: { size?: number; title?: boolean }) {
  const mark = size < 24 || size % 24 === 8 ? SMALL_MARK : MARK;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${mark.grid} ${mark.grid}`}
      fill="currentColor"
      role={title ? 'img' : undefined}
      aria-label={title ? PRODUCT.name : undefined}
      aria-hidden={title ? undefined : true}
    >
      <path d={markPath(mark)} />
    </svg>
  );
}
