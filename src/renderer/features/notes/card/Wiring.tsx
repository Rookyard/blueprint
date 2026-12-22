/** What uses this and what it uses, drawn as a small piece of blueprint: a pin for every connection. */
import { useState } from 'react';
import type { SymbolKind } from '../../../../shared';
import { goTo, type OpenOptions } from '../../../workspace/store';
import { type End, kindColor, sayEnd } from './facts';
import css from './Wiring.module.css';

const ROW = 24;
const MIDDLE = 76;
const CHIP = 16;
/** Longer lists end in "3 more" until the person asks for them. */
const FEW = 5;

export interface WiringProps {
  name: string;
  kind: SymbolKind;
  usedBy: End[];
  uses: End[];
  words?: { usedBy: string; uses: string; nothingIn: string; nothingOut: string };
  /** Something was picked, so the card can close. */
  onGo: () => void;
}
const plain = {
  usedBy: 'Used by',
  uses: 'Uses',
  nothingIn: 'Nothing uses it yet',
  nothingOut: 'Nothing else',
};

export function Wiring({ name, kind, usedBy, uses, words = plain, onGo }: WiringProps) {
  const [all, setAll] = useState({ in: false, out: false });
  const [active, setActive] = useState<string | null>(null);
  const cut = (list: End[], open: boolean) => (open || list.length <= FEW ? list : list.slice(0, FEW - 1));
  const left = cut(usedBy, all.in);
  const right = cut(uses, all.out);
  const leftRows = Math.max(1, left.length + (left.length < usedBy.length ? 1 : 0));
  const rightRows = Math.max(1, right.length + (right.length < uses.length ? 1 : 0));
  const rows = Math.max(leftRows, rightRows);
  const height = rows * ROW;
  const go = (end: End, options: OpenOptions) => {
    goTo(end.id.includes('#') ? { symbolId: end.id } : { path: end.path }, options);
    onGo();
  };

  const column = (list: End[], total: number, direction: 'in' | 'out') => {
    const side = direction === 'in' ? 'left' : 'right';
    const heading = direction === 'in' ? words.usedBy : words.uses;
    return (
      <section className={css[side]} aria-label={`${heading} ${total}`}>
        <h4 className={css.heading}>
          {heading} <span className={css.count}>{total}</span>
        </h4>
        <ul style={{ height, justifyContent: 'center' }}>
          {total === 0 && (
            <li className={css.none}>{direction === 'in' ? words.nothingIn : words.nothingOut}</li>
          )}
          {list.map((end) => (
            <li key={end.id}>
              <button
                type="button"
                className={css.end}
                aria-label={sayEnd(end, direction, name)}
                onClick={(e) => go(end, { beside: e.ctrlKey || e.metaKey })}
                onPointerEnter={() => setActive(direction + end.id)}
                onPointerLeave={() => setActive(null)}
                onFocus={() => setActive(direction + end.id)}
                onBlur={() => setActive(null)}
              >
                <span className={css.name}>
                  <b className="code">{end.name}</b>
                  {end.times > 1 && <i aria-hidden="true">{end.times}×</i>}
                  {end.file && <small aria-hidden="true">{end.file}</small>}
                </span>
                <span className={css.pin} style={{ background: kindColor[end.kind] }} />
              </button>
            </li>
          ))}
          {list.length < total && (
            <li>
              <button
                type="button"
                className={css.more}
                onClick={() => setAll((s) => ({ ...s, [direction]: true }))}
              >
                {total - list.length} more
              </button>
            </li>
          )}
        </ul>
      </section>
    );
  };

  const wires = [
    ...left.map((end, i) => ({ end, key: `in${end.id}`, d: wire(i, leftRows, rows, 'in') })),
    ...right.map((end, i) => ({ end, key: `out${end.id}`, d: wire(i, rightRows, rows, 'out') })),
  ];
  // The one being pointed at is drawn last, so nothing crosses it.
  wires.sort((a, b) => Number(a.key === active) - Number(b.key === active));

  // With nothing on one side, long names on the other side may have its room.
  const long = (list: End[]) => list.some((e) => e.name.length + (e.file?.length ?? 0) > 18);
  const roomy =
    usedBy.length === 0 && long(uses) ? 'right' : uses.length === 0 && long(usedBy) ? 'left' : null;

  return (
    <div className={css.wiring} data-roomy={roomy}>
      {column(left, usedBy.length, 'in')}
      <svg className={css.wires} width={MIDDLE} height={height} aria-hidden="true">
        {wires.map(({ end, key, d }) => (
          <path key={key} d={d} data-active={key === active} data-likely={end.likely} />
        ))}
        <rect
          x={(MIDDLE - CHIP) / 2}
          y={(height - CHIP) / 2}
          width={CHIP}
          height={CHIP}
          rx={4}
          fill={kindColor[kind]}
        />
      </svg>
      {column(right, uses.length, 'out')}
    </div>
  );
}

/** From a pin along the row, around a corner, into the middle: the way a drafting line would go. */
export function wire(index: number, count: number, rows: number, direction: 'in' | 'out'): string {
  const middle = Math.round((rows * ROW) / 2) + 0.5;
  const y = Math.round(((rows - count) * ROW) / 2 + index * ROW + ROW / 2) + 0.5;
  const mirror = (x: number) => (direction === 'in' ? x : MIDDLE - x);
  const end = (MIDDLE - CHIP) / 2;
  const bend = 15.5;
  if (Math.abs(y - middle) < 1.5) return `M${mirror(0)} ${middle}H${mirror(end)}`;
  const r = Math.min(6, Math.abs(y - middle) / 2);
  const down = y < middle ? 1 : -1;
  return [
    `M${mirror(0)} ${y}`,
    `H${mirror(bend - r)}`,
    `Q${mirror(bend)} ${y} ${mirror(bend)} ${y + r * down}`,
    `V${middle - r * down}`,
    `Q${mirror(bend)} ${middle} ${mirror(bend + r)} ${middle}`,
    `H${mirror(end)}`,
  ].join('');
}
