/** The wires, in one drawing under the boxes. */
import { type CSSProperties, memo, type PointerEvent } from 'react';
import type { SceneWire } from './model/scene';
import { useHot } from './sheet';
import css from './Wires.module.css';

export interface DrawnWire {
  wire: SceneWire;
  path: string;
  /** Middle of the wire, for its count. */
  middle: { x: number; y: number };
  color: string;
  fresh: boolean;
}
export interface WiresProps {
  wires: DrawnWire[];
  /** Areas and files: thickness says how many connections there are. */
  counted: boolean;
  onHover?: (wire: SceneWire | null, at?: { x: number; y: number }) => void;
  onPick?: (wire: SceneWire) => void;
}
export function Wires({ wires, counted, onHover, onPick }: WiresProps) {
  return (
    <svg className={css.sheet} data-wires="" aria-hidden="true">
      {wires.map((w) => (
        <WireLine key={w.wire.id} drawn={w} counted={counted} onHover={onHover} onPick={onPick} />
      ))}
      {counted && wires.map((w) => <Count key={w.wire.id} drawn={w} />)}
    </svg>
  );
}

const useLit = (wire: SceneWire): 'yes' | 'no' | 'plain' =>
  useHot((h) => {
    if (h.wire) return h.wire === wire.id ? 'yes' : h.selected ? 'no' : 'plain';
    if (h.pin) return h.pin === `${wire.from} ${wire.fromPin ?? wire.links[0]?.to}` ? 'yes' : 'plain';
    const at = h.hovered ?? h.selected;
    if (!at) return 'plain';
    if (wire.from === at || wire.to === at) return 'yes';
    return h.selected ? 'no' : 'plain';
  });

const WireLine = memo(function WireLine({
  drawn: { wire, path, color, fresh },
  counted,
  onHover,
  onPick,
}: Omit<WiresProps, 'wires'> & { drawn: DrawnWire }) {
  const lit = useLit(wire);
  if (wire.minor && lit !== 'yes') return null;
  const strength = counted ? thickness(wire.links.length) : 1.5;
  const style = { '--kind': color, '--width': strength } as CSSProperties;
  const hover = (e: PointerEvent) => onHover?.(wire, { x: e.clientX, y: e.clientY });
  return (
    <g
      className={css.wire}
      style={style}
      data-lit={lit}
      data-kind={counted ? 'calls' : wire.kind}
      data-likely={wire.likely || undefined}
      data-fresh={fresh || undefined}
    >
      <path className={css.line} d={path} pathLength={fresh ? 1 : undefined} />
      {onPick && (
        // biome-ignore lint/a11y/noStaticElementInteractions: every wire is also in the list view and on the pins
        <path
          className={css.reach}
          d={path}
          onPointerEnter={hover}
          onPointerMove={hover}
          onPointerLeave={() => onHover?.(null)}
          onClick={(e) => {
            e.stopPropagation();
            onPick(wire);
          }}
        />
      )}
    </g>
  );
});

function Count({ drawn: { wire, middle, color } }: { drawn: DrawnWire }) {
  const lit = useLit(wire);
  const text = String(wire.links.length);
  if (wire.links.length < 2 || (wire.minor && lit !== 'yes')) return null;
  const width = 11 + text.length * 7;
  return (
    <g className={css.count} data-lit={lit} style={{ '--kind': color } as CSSProperties}>
      <rect x={middle.x - width / 2} y={middle.y - 8.5} width={width} height={17} rx={4} />
      <text x={middle.x} y={middle.y + 3.8} textAnchor="middle">
        {text}
      </text>
    </g>
  );
}
export const thickness = (connections: number) => Math.min(6, 1.5 + Math.log2(connections) * 0.65);

/** What each kind of line looks like, for the key under the picture. */
export function WireSample({ kind }: { kind: SceneWire['kind'] }) {
  return (
    <svg width="26" height="8" className={css.sample} aria-hidden="true">
      <g className={css.wire} data-kind={kind} data-lit="plain" style={{ '--width': 1.5 } as CSSProperties}>
        <path className={css.line} d="M1 4H25" />
      </g>
    </svg>
  );
}
