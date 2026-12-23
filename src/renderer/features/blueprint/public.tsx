/** What other features may use from the blueprint. The props are the promise, the insides are not. */
import { type CSSProperties, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SymbolId } from '../../../shared';
import { nameOfSymbol } from '../../../shared';
import { useGraph } from '../../state/graph';
import { cx } from '../../ui';
import { About } from '../notes/public';
import { kindIcon } from './kindIcon';
import css from './Mini.module.css';
import { atlasOf } from './model/atlas';
import { wirePath } from './model/layout';
import { MINI_ROW, miniLayout } from './model/mini';
import { count } from './model/scene';
import { kindWord, sayConnections } from './model/words';
import { openBlueprint } from './open';
import { kindColor } from './sheet';

export { kindIcon } from './kindIcon';
export { type BlueprintMarks, markBlueprint } from './marks';
/** Keeps a function in sight while a blueprint is in front, without taking the keyboard. */
export const followInBlueprint = (id: SymbolId): void => openBlueprint.current?.follow(id);
export { kindColor } from './sheet';
export { TouchedBlueprint, type TouchedBlueprintProps, type TouchKind } from './Touched';

export interface MiniBlueprintProps {
  /** The box in the middle. */
  center: SymbolId;
  /** How many steps of connected boxes to show around it. */
  reach?: number;
  /** Boxes to mark, with a CSS color, for example the one an agent is writing. */
  marks?: Record<SymbolId, string>;
  onPick?: (id: SymbolId) => void;
}
/**
 * A small live blueprint around one box, for the watch panel and the timeline. It takes the width
 * it's given and is as tall as it needs to be. When there's little room it shows fewer steps.
 */
export function MiniBlueprint({ center, reach = 1, marks, onPick }: MiniBlueprintProps) {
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
  const mini = useMemo(
    () => miniLayout(atlas, center, Math.max(0, Math.min(3, reach)), Math.max(120, width)),
    [atlas, center, reach, width],
  );
  const middle = MINI_ROW / 2;
  return (
    <div ref={root} className={css.mini} style={{ height: mini.height + 8 }}>
      {width > 0 && (
        <>
          <svg aria-hidden="true">
            {mini.wires.map(({ id, from, to }) => {
              const color = kindColor(atlas.box(from.id)?.kind ?? 'function');
              const near = from.step === 0 || to.step === 0;
              return (
                <path
                  key={id}
                  d={wirePath({ x: from.x + from.width, y: from.y + middle }, { x: to.x, y: to.y + middle })}
                  style={near ? { stroke: color } : undefined}
                />
              );
            })}
          </svg>
          {mini.boxes.map((at) => {
            const box = atlas.box(at.id);
            const kind = box?.kind ?? 'function';
            const Glyph = kindIcon(kind);
            const name = box?.name ?? nameOfSymbol(at.id);
            const mark = marks?.[at.id];
            const says = box
              ? `${name}, ${kindWord(kind, name)}, ${sayConnections(at.id, atlas)}`
              : `${name}, new`;
            return (
              <About key={at.id} target={{ symbolId: at.id }}>
                <button
                  type="button"
                  className={css.box}
                  data-center={at.step === 0 || undefined}
                  data-new={!box || undefined}
                  data-marked={mark ? true : undefined}
                  aria-label={says}
                  disabled={!onPick}
                  style={
                    {
                      left: at.x,
                      top: at.y,
                      width: at.width,
                      '--kind': kindColor(kind),
                      '--mark': mark,
                    } as CSSProperties
                  }
                  onClick={() => onPick?.(at.id)}
                >
                  {at.step === 0 ? (
                    <Glyph size={13} aria-hidden="true" />
                  ) : (
                    <span className={css.tile} aria-hidden="true" />
                  )}
                  <span className={cx('code', css.name)}>{name}</span>
                </button>
              </About>
            );
          })}
          {mini.more.map((m) => (
            <span key={`${m.x}`} className={css.more} style={{ left: m.x, top: m.y, width: m.width }}>
              {count(m.count, 'more', 'more')}
            </span>
          ))}
        </>
      )}
    </div>
  );
}
