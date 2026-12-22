/** The marks on the line. An agent's turn is a small blueprint box, because that's what it made. */
import { ArrowUUpLeft, FlagPennant } from '@phosphor-icons/react';
import type { Actor } from '../../../shared';
import { useActor } from '../../ui';
import css from './Line.module.css';
import type { StopKind } from './rows';

export const GUTTER = 60;
export const TRUNK = 38;

export function NodeMark({
  kind,
  actor,
  open = false,
  picked = false,
  pinned = false,
}: {
  kind: StopKind;
  actor: Actor;
  open?: boolean;
  picked?: boolean;
  pinned?: boolean;
}) {
  const { color } = useActor(actor);
  if (kind === 'turn') {
    return (
      <svg
        className={css.node}
        data-shape="box"
        width="24"
        height="20"
        viewBox="0 0 24 20"
        aria-hidden="true"
      >
        <rect className={css.boxBack} x="1" y="1" width="22" height="18" rx="3.5" stroke={color} />
        <path
          d="M1 7.5 V4.5 A3.5 3.5 0 0 1 4.500 1 H19.500 A3.500 3.500 0 0 1 23 4.500 V7.500 Z"
          fill={color}
        />
        <circle className={css.pin} cx="6" cy="13" r="2" stroke={color} data-open={open} />
        <circle className={css.pin} cx="18" cy="13" r="2" stroke={color} data-open={open} />
      </svg>
    );
  }
  if (kind === 'point') {
    return (
      <span className={css.node} data-shape="flag" aria-hidden="true">
        <FlagPennant size={16} weight="fill" />
      </span>
    );
  }
  if (kind === 'back') {
    return (
      <span className={css.node} data-shape="back" aria-hidden="true">
        <ArrowUUpLeft size={12} weight="bold" />
      </span>
    );
  }
  if (kind === 'start') {
    // The sign for "ground" in technical drawings: this is where it all stands.
    return (
      <svg
        className={css.node}
        data-shape="ground"
        width="34"
        height="18"
        viewBox="0 0 34 18"
        aria-hidden="true"
      >
        <path d="M2 4 H32" />
        <path className={css.hatch} d="M8 4 l-5 8 M15 4 l-5 8 M22 4 l-5 8 M29 4 l-5 8" />
      </svg>
    );
  }
  return (
    <span
      className={css.node}
      data-shape={kind === 'safety' ? 'tick' : kind === 'outside' ? 'ring' : 'dot'}
      data-picked={picked}
      data-pinned={pinned}
      aria-hidden="true"
    />
  );
}
