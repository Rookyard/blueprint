import { PRODUCT } from '../../shared';

/** Two boxes and the wire between them, standing up to make a "b". */
export function Logo({ size = 24, title }: { size?: number; title?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      role={title ? 'img' : undefined}
      aria-label={title ? PRODUCT.name : undefined}
      aria-hidden={title ? undefined : true}
    >
      <rect x="3.2" y="2.7" width="6.1" height="6.1" fill="currentColor" stroke="none" />
      <path d="M6.2 8v5.2c0 1.6 1 2.6 2.6 2.6h1.4" />
      <rect x="11.2" y="10.4" width="9.6" height="9.6" />
    </svg>
  );
}
