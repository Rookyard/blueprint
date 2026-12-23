/** One change as a small blueprint: every function it touches, wired together, and what's around them. */
import { type CSSProperties, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SymbolId } from '../../../shared';
import { nameOfSymbol } from '../../../shared';
import { useGraph } from '../../state/graph';
import { cx } from '../../ui';
import { About } from '../notes/public';
import { kindIcon } from './kindIcon';
import { atlasOf } from './model/atlas';
import { wirePath } from './model/layout';
import { TOUCHED_ROW, touchedPicture } from './model/touched';
import { kindWord } from './model/words';
import { kindColor } from './sheet';
import css from './Touched.module.css';

export type TouchKind = 'added' | 'changed' | 'removed';
const SIGN: Record<TouchKind, string> = { added: '+', changed: '~', removed: '−' };
const WORD: Record<TouchKind, string> = { added: 'new', changed: 'changed', removed: 'gone' };

export interface TouchedBlueprintProps {
  /** What happened to each function. */
  touched: Readonly<Record<SymbolId, TouchKind>>;
  /** The one being looked at. */
  picked?: SymbolId | null;
  onPick: (id: SymbolId, touched: boolean) => void;
  /** Boxes on top of each other, at most. */
  rows?: number;
}
export function TouchedBlueprint({ touched, picked, onPick, rows = 5 }: TouchedBlueprintProps) {
  const graph = useGraph((s) => s.graph);
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const watch = new ResizeObserver(() => setWidth(element.clientWidth));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  const atlas = useMemo(() => atlasOf(graph), [graph]);
  const picture = useMemo(
    () => touchedPicture(atlas, Object.keys(touched), Math.max(120, width - 8), rows),
    [atlas, touched, width, rows],
  );
  const middle = TOUCHED_ROW / 2;
  return (
    <div ref={root} className={css.touched} style={{ height: picture.height + 8 }}>
      {width > 0 && (
        <>
          <svg aria-hidden="true">
            {picture.wires.map(({ id, from, to }) => (
              <path
                key={id}
                d={wirePath({ x: from.x + from.width, y: from.y + middle }, { x: to.x, y: to.y + middle })}
                data-both={from.touched && to.touched}
                style={
                  from.touched && to.touched
                    ? { stroke: kindColor(atlas.box(from.id)?.kind ?? 'function') }
                    : undefined
                }
              />
            ))}
          </svg>
          {picture.boxes.map((at) => {
            const kind = atlas.box(at.id)?.kind ?? 'function';
            const Glyph = kindIcon(kind);
            const name = atlas.box(at.id)?.name ?? nameOfSymbol(at.id);
            const what = touched[at.id];
            return (
              <About key={at.id} target={{ symbolId: at.id }}>
                <button
                  type="button"
                  className={css.box}
                  data-touched={at.touched}
                  data-what={what}
                  aria-current={picked === at.id || undefined}
                  aria-label={`${name}, ${kindWord(kind, name)}, ${what ? WORD[what] : 'next to it'}`}
                  style={
                    { left: at.x, top: at.y, width: at.width, '--kind': kindColor(kind) } as CSSProperties
                  }
                  onClick={() => onPick(at.id, at.touched)}
                >
                  {at.touched ? (
                    <Glyph size={13} aria-hidden="true" />
                  ) : (
                    <span className={css.tile} aria-hidden="true" />
                  )}
                  <span className={cx('code', css.name)}>{name}</span>
                  {what && (
                    <span className={css.sign} aria-hidden="true">
                      {SIGN[what]}
                    </span>
                  )}
                </button>
              </About>
            );
          })}
        </>
      )}
    </div>
  );
}
