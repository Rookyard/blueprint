/**
 * Where the work happens: one side or two. Views sit in one flat list and are only placed over a
 * side, so moving a tab across never closes and reopens what's in it.
 */
import {
  type CSSProperties,
  type DragEvent,
  memo,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { ProjectPath } from '../../shared';
import { closeTabsSafely } from '../app/closing';
import { useProject } from '../state/project';
import { Splitter, toast } from '../ui';
import { useDrag } from './drag';
import { EmptyPane } from './EmptyPane';
import { useFileList } from './file-list';
import { focusFollows } from './focus';
import { titleOf } from './names';
import { sortOutside } from './outside';
import { viewType } from './registry';
import { GAP } from './room';
import { Safe } from './Safe';
import css from './Stage.module.css';
import { activeTab, moveTab, openView, showPane, useWorkspace } from './store';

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

  const files = useFileDrop(stage);
  const room = Math.max(1, width - GAP);
  const left = Math.round(Math.max(LEAST, Math.min(room - LEAST, room * split)));
  const style = { '--left': two ? `${left}px` : '100%' } as CSSProperties;
  return (
    <div ref={stage} className={css.stage} style={style} data-stage data-part="stage" {...files.handlers}>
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
            usual={room / 2}
            onResize={(size) => useWorkspace.setState({ split: size / room })}
          />
        </div>
      )}
      <DropZones two={two} files={files.over} />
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

type Zone = 'left' | 'right' | 'all';
/** What the file list puts on a drag: a JSON list of paths. */
const FILES = 'application/x-project-files';

/** Files dragged from the sidebar open where they're dropped: here, or beside what's open. */
function useFileDrop(stage: RefObject<HTMLElement | null>) {
  const [over, setOver] = useState<Zone | null>(null);
  const zoneAt = (x: number): Zone => {
    const { panes, split } = useWorkspace.getState();
    const box = stage.current?.getBoundingClientRect();
    if (!box) return 'all';
    const share = (x - box.left) / box.width;
    if (panes.length > 1) return share < split ? 'left' : 'right';
    if (panes[0]?.tabs.length === 0) return 'all';
    return share < 0.25 ? 'left' : share > 0.6 ? 'right' : 'all';
  };
  const wanted = (e: DragEvent) =>
    e.dataTransfer.types.includes(FILES) || e.dataTransfer.types.includes('Files');
  // On the way down, before the code editor takes the paths for text to insert.
  const handlers = {
    onDragOverCapture: (e: DragEvent) => {
      if (!wanted(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      setOver(zoneAt(e.clientX));
    },
    onDragLeaveCapture: (e: DragEvent) => {
      if (!stage.current?.contains(e.relatedTarget as Node | null)) setOver(null);
    },
    onDropCapture: (e: DragEvent) => {
      if (!wanted(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(null);
      const own = e.dataTransfer.getData(FILES);
      openFiles(own ? pathsFrom(own) : fromOutside([...e.dataTransfer.files]), zoneAt(e.clientX));
    },
  };
  return { over, handlers };
}
/** Without this the editor would write what's in the file into the code. */
function fromOutside(files: File[]): ProjectPath[] {
  const { bridge } = window;
  const root = useProject.getState().current?.root;
  if (!bridge || !root) return [];
  const { inside, outside } = sortOutside(
    files.map((file) => bridge.pathOf(file)),
    root,
    useFileList.getState().paths,
  );
  if (outside.length > 0) {
    toast(
      outside.length === 1 ? `${outside[0]} isn't in this project.` : "Those files aren't in this project.",
      {
        hint: 'Copy it into the project folder first, then it shows in the list of files.',
      },
    );
  }
  return inside.slice(0, 20);
}
function pathsFrom(text: string): ProjectPath[] {
  try {
    const list: unknown = JSON.parse(text);
    const known = new Set(useFileList.getState().paths);
    // Folders have nothing to show here.
    return Array.isArray(list) ? list.filter((path) => known.has(path)).slice(0, 20) : [];
  } catch {
    return [];
  }
}
export function openFiles(paths: ProjectPath[], zone: Zone) {
  for (const path of paths) {
    const { panes } = useWorkspace.getState();
    if (zone === 'all') openView('editor', { path });
    else if (panes.length > 1) {
      // From the other side, so it lands on this one even when that one has the file too.
      showPane(panes[zone === 'left' ? 1 : 0]?.id ?? '');
      openView('editor', { path }, { beside: true });
    } else {
      const id = openView('editor', { path });
      if (id) moveTab(id, { beside: zone });
    }
  }
}

function DropZones({ two, files }: { two: boolean; files: Zone | null }) {
  const tab = useDrag((s) => (s.id !== null && s.drop?.kind === 'side' ? s.drop.side : null));
  const over = tab ?? files;
  if (!over) return null;
  return (
    <div className={css.zones} data-two={two} aria-hidden="true">
      <div className={css.zone} data-side={over} />
    </div>
  );
}
