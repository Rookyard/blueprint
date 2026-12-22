/** Stepping, drawn with what the blueprint is made of: boxes and the wires between them. */
import type { Icon, IconProps } from '@phosphor-icons/react';

function Drawn({ size = 16, paths }: IconProps & { paths: string[] }) {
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
      <rect x={5} y={9.6} width="6" height="4.4" rx="1.2" />
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
const OVER = ['M1.6 8.4C2.4 4.4 5 2.8 8 2.8s5.4 1.6 6.2 5', 'm11.8 6 2.5 2 1.4-2.8'];
const INTO = ['M8 1.4v5.4', 'M5.6 4.8 8 7.2l2.4-2.4'];
const OUT = ['M8 7.2V1.6', 'M5.6 4 8 1.6 10.4 4'];
/** Past the box. */
export const StepOver = (({ size }: IconProps) => <Drawn size={size} paths={OVER} />) as unknown as Icon;
/** Along the wire, into the box. */
export const StepInto = (({ size }: IconProps) => <Drawn size={size} paths={INTO} />) as unknown as Icon;
/** Back out to where it was called. */
export const StepOut = (({ size }: IconProps) => <Drawn size={size} paths={OUT} />) as unknown as Icon;

/** A breakpoint as it looks beside the code: a dot stops, one with lines stops sometimes, a diamond only writes. */
export function PointIcon({ shape, on }: { shape: 'dot' | 'some' | 'log' | 'lost'; on: boolean }) {
  const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4 };
  const body = on ? { fill: 'currentColor' } : line;
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      {shape === 'log' && <path d="M6 .7 11.3 6 6 11.3.7 6Z" {...body} />}
      {(shape === 'dot' || shape === 'some') && <circle cx="6" cy="6" r="4.6" {...body} />}
      {shape === 'some' && (
        <path
          d="M3.8 4.8h4.4M3.8 7.2h4.4"
          fill="none"
          stroke={on ? 'var(--panel)' : 'currentColor'}
          strokeWidth="1.5"
        />
      )}
      {shape === 'lost' && (
        <>
          <circle cx="6" cy="6" r="4.2" {...line} strokeDasharray="2.2 1.9" />
          <path d="M3.1 8.9 8.9 3.1" {...line} />
        </>
      )}
    </svg>
  );
}
