/**
 * Where the work happens: one side or two. Views sit in one flat list and are only placed over a
 * side, so moving a tab across never closes and reopens what's in it.
 */
import { type CSSProperties, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { closeTabsSafely } from '../app/closing';
import { Splitter } from '../ui';
import { useDrag } from './drag';
import { EmptyPane } from './EmptyPane';
import { focusFollows } from './focus';
import { titleOf } from './names';
import { viewType } from './registry';
import { GAP } from './room';
import { Safe } from './Safe';
import css from './Stage.module.css';
import { activeTab, showPane, useWorkspace } from './store';

/** The narrowest a side gets. */
const LEAST = 260;
type Side = 'only' | 'left' | 'right';

export function Stage() {
  const panes = useWorkspace((s) => s.panes);
  const activePane = useWorkspace((s) => s.activePane);
  const split = useWorkspace((s) => s.split);
  const stage = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const two = panes.length > 1;
  const front = useWorkspace((s) => activeTab(s)?.id);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when another tab comes to the front
  useEffect(focusFollows, [front]);

  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const place = new Map<string, { side: Side; paneId: string; shown: boolean }>();
  panes.forEach((pane, index) => {
    const side = two ? (index === 0 ? 'left' : 'right') : 'only';
    for (const id of pane.tabs) place.set(id, { side, paneId: pane.id, shown: pane.active === id });
  });
  // A tab is built the first time it's looked at, so forty restored tabs cost as much as one.
  const [visited, setVisited] = useState<string[]>([]);
  const showing = panes.map((p) => p.active).join();
  useEffect(() => {
    const ids = showing.split(',').filter(Boolean);
    setVisited((old) => (ids.every((id) => old.includes(id)) ? old : [...new Set([...old, ...ids])]));
  }, [showing]);
  const built = [...new Set([...visited, ...panes.flatMap((p) => p.active ?? [])])].filter((id) =>
    place.has(id),
  );

  const room = Math.max(1, width - GAP);
  const left = Math.round(Math.max(LEAST, Math.min(room - LEAST, room * split)));
  const style = { '--left': two ? `${left}px` : '100%' } as CSSProperties;
  return (
    <div ref={stage} className={css.stage} style={style} data-stage data-part="stage">
      {built.map((id) => {
        const at = place.get(id);
        return (
          at && (
            <View
              key={id}
              id={id}
              paneId={at.paneId}
              side={at.side}
              shown={at.shown}
              front={two && at.paneId === activePane}
            />
          )
        );
      })}
      {panes.every((p) => p.tabs.length === 0) && (
        <section className={css.view} data-side="only" aria-label="Nothing open">
          <EmptyPane />
        </section>
      )}
      {two && (
        <div className={css.splitter}>
          <Splitter
            axis="x"
            label="Width of the left side"
            size={left}
            min={LEAST}
            max={Math.max(LEAST, room - LEAST)}
            grows="forward"
            onResize={(size) => useWorkspace.setState({ split: size / room })}
          />
        </div>
      )}
      <DropZones two={two} />
    </div>
  );
}

interface ViewProps {
  id: string;
  paneId: string;
  side: Side;
  shown: boolean;
  front: boolean;
}
const View = memo(function View({ id, paneId, side, shown, front }: ViewProps) {
  const tab = useWorkspace((s) => s.tabs[id]);
  const type = tab && viewType(tab.type);
  if (!tab || !type) return null;
  const title = titleOf(tab);
  return (
    <section
      className={css.view}
      aria-label={side === 'only' ? title : `${title}, ${side} side`}
      hidden={!shown}
      data-view={id}
      data-side={side}
      data-front={front}
      tabIndex={-1}
      onPointerDownCapture={() => showPane(paneId)}
      onFocusCapture={() => showPane(paneId)}
    >
      <Safe name={title} onClose={() => void closeTabsSafely([id])}>
        <type.component params={tab.params} tabId={id} visible={shown} />
      </Safe>
    </section>
  );
});

function DropZones({ two }: { two: boolean }) {
  const dragging = useDrag((s) => s.id !== null);
  const drop = useDrag((s) => s.drop);
  if (!dragging) return null;
  const over = drop?.kind === 'side' ? drop.side : null;
  return (
    <div className={css.zones} data-two={two} aria-hidden="true">
      {over && <div className={css.zone} data-side={over} />}
    </div>
  );
}
