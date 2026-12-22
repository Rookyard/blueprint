/** Stepping, drawn with what the blueprint is made of: boxes and the wires between them. */
import type { Icon, IconProps } from '@phosphor-icons/react';

const drawn = (paths: string[], box: [number, number]): Icon =>
  (function StepIcon({ size = 16 }: IconProps) {
    const [x, y] = box;
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x={x} y={y} width="6" height="4.4" rx="1.2" />
        {paths.map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    );
  }) as unknown as Icon;

/** Past the box. */
export const StepOver = drawn(['M1.6 8.4C2.4 4.4 5 2.8 8 2.8s5.4 1.6 6.2 5', 'm11.8 6 2.5 2 1.4-2.8'], [5, 9.6]);
/** Along the wire, into the box. */
export const StepInto = drawn(['M8 1.4v5.4', 'M5.6 4.8 8 7.2l2.4-2.4'], [5, 9.6]);
/** Back out to where it was called. */
export const StepOut = drawn(['M8 7.2V1.6', 'M5.6 4 8 1.6 10.4 4'], [5, 9.6]);
