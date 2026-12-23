/** The drawing itself: boxes and wires on dotted paper, that you can move around and zoom into. */
import {
  Background,
  BackgroundVariant,
  type Node,
  type NodeChangeset,
  type NodeProps,
  ReactFlow,
  useReactFlow,
  useViewport,
  ViewportPortal,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useMotion } from '../../app/motion';
import { useProject } from '../../state/project';
import { withCtrl } from '../../workspace/keys';
import { dragged, layoutFor, rememberMoved, startMove, undoMove } from './arrangements';
import { Box, type BoxProps } from './Box';
import css from './Canvas.module.css';
import { Frames } from './Frames';
import type { Live } from './live';
import type { Marked } from './marked';
import { alike, keep } from './model/keep';
import {
  type Bounds,
  frameOf,
  goesBack,
  type Lane,
  type Layout,
  laneBack,
  laneThrough,
  type Point,
  stillClear,
  wirePath,
} from './model/layout';
import { HEAD, pinIn, pinOut } from './model/measure';
import type { Scene, SceneBox, SceneWire } from './model/scene';
import { direction, doorway, type Scope } from './model/scope';
import { sayWire } from './model/words';
import { kindColor, pickAnother, useHot, useSheet } from './sheet';
import {
  besideBox,
  type Camera,
  cameraInto,
  fitCamera,
  reveal,
  scaleCamera,
  ZOOM_MAX,
  ZOOM_MIN,
} from './view';
import { type DrawnWire, Wires } from './Wires';

export interface CanvasHandle {
  fit: (all?: boolean) => void;
  zoom: (factor: number) => void;
  /** Picks a box and brings it into sight. `quietly` leaves the keyboard on the drawing itself. */
  focus: (id: string, quietly?: boolean) => void;
  /** Brings a box into sight and changes nothing else. */
  bring: (id: string) => void;
  /** Puts the keyboard on the drawing, so the arrow keys and Escape work there. */
  wake: () => void;
}
/** The credit is on the title block already. */
const PRO = { hideAttribution: true };
interface CanvasProps {
  scope: Scope;
  scene: Scene;
  /** Changes when the person asked to see something else here, so the drawing may move. */
  shape: string;
  /** The code has been read completely. */
  settled: boolean;
  live: Live;
  /** What other features have to say about boxes and wires. */
  marked: Marked;
  visible: boolean;
  onWire: (wire: SceneWire) => void;
  onOut: () => void;
  onFocusOn: (id: string) => void;
  onPeek: (id: string) => void;
  /** Puts a frame around what's picked. */
  onFrame: () => void;
  /** Small buttons under the picked box. */
  tools: (box: SceneBox) => ReactNode;
  ref?: Ref<CanvasHandle>;
}
type BoxNode = Node<BoxProps & Record<string, unknown>, 'box'>;

/** Wires are drawn by `Wires`, which knows every pin. */
const NO_HANDLES: NonNullable<BoxNode['handles']> = [];
const CORNER = { x: 0, y: 0 };
const NO_SIZE = { width: 0, height: 0 };
const sameNode = (a: BoxNode, b: BoxNode) =>
  a.position === b.position &&
  a.measured === b.measured &&
  a.zIndex === b.zIndex &&
  a.className === b.className &&
  alike(a.data, b.data);
const sameWire = (a: DrawnWire, b: DrawnWire) =>
  a.path === b.path &&
  a.wire === b.wire &&
  a.color === b.color &&
  a.fresh === b.fresh &&
  a.middle.x === b.middle.x &&
  a.middle.y === b.middle.y;
const nodeTypes = { box: ({ data }: NodeProps<BoxNode>) => <Box {...data} /> };

/** Keeps the small buttons beside their box, and all of them in sight at the edge of a narrow pane. */
function ToolsBeside({ box, children }: { box: Bounds; children: ReactNode }) {
  const camera = useViewport();
  const ref = useRef<HTMLDivElement>(null);
  const place = useRef(() => {});
  place.current = () => {
    const tools = ref.current;
    const pane = tools?.offsetParent as HTMLElement | null | undefined;
    if (!tools || !pane) return;
    const { x, y } = besideBox(
      box,
      camera,
      { width: pane.offsetWidth, height: pane.offsetHeight },
      { width: tools.offsetWidth, height: tools.offsetHeight },
    );
    tools.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };
  useLayoutEffect(() => place.current());
  useEffect(() => {
    const pane = ref.current?.offsetParent;
    if (!pane) return;
    const watch = new ResizeObserver(() => place.current());
    watch.observe(pane);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={ref} className={css.beside}>
      {children}
    </div>
  );
}
export const isDoor = (box: SceneBox) =>
  box.look === 'file' || box.look === 'group' || box.kind === 'area' || box.kind === 'folder';

const rect = (layout: Layout, id: string | null) => {
  const place = id ? layout.places.get(id) : undefined;
  const size = id ? layout.sizes.get(id) : undefined;
  return place && size ? { ...place, ...size } : null;
};
/** A box that fills the pane for a moment, on the way in or out of what's inside it. */
interface Door {
  box: SceneBox;
  at: Bounds;
  camera: Camera;
  way: 'in' | 'out';
}
function DoorView({ door: { box, at, camera, way } }: { door: Door }) {
  const { zoom } = camera;
  return (
    <div
      className={css.door}
      data-way={way}
      aria-hidden="true"
      style={{
        left: at.x * zoom + camera.x,
        top: at.y * zoom + camera.y,
        width: at.width * zoom,
        height: at.height * zoom,
        borderRadius: 7 * zoom,
      }}
    >
      <div
        className="code"
        style={{
          height: HEAD * zoom,
          paddingLeft: 32 * zoom,
          background: kindColor(box.tint),
          fontSize: 13 * zoom,
          lineHeight: `${HEAD * zoom}px`,
        }}
      >
        {box.name}
      </div>
    </div>
  );
}
/** Like `useMemo` for a list, where every part that didn't change stays the same object. */
function useKept<T>(
  make: () => T[],
  id: (one: T) => string,
  same: (a: T, b: T) => boolean,
  when: unknown[],
): T[] {
  const last = useRef<T[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `when` says what the list is made from
  const now = useMemo(() => keep(last.current, make(), id, same), when);
  last.current = now;
  return now;
}
const LEAVE = 190;
const ARRIVE = 300;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function Canvas(props: CanvasProps) {
  const { scope, scene, shape, settled, live, marked, visible } = props;
  const { onWire, onOut, onFocusOn, onPeek, onFrame, tools } = props;
  const { hot, actions, atlas } = useSheet();
  const project = useProject((s) => s.current?.id ?? '');
  const { calm } = useMotion();
  const flow = useReactFlow();
  const frame = useRef<HTMLDivElement>(null);
  const pane = useRef({ width: 0, height: 0 });
  /** The person moved the camera, so it's theirs until they go somewhere else. */
  const steered = useRef(false);
  const turn = useRef(0);
  const busy = useRef(false);
  const [phase, setPhase] = useState<'still' | 'leaving' | 'arriving' | 'opening' | 'moving'>('still');
  const [door, setDoor] = useState<Door | null>(null);
  const [goingInto, setGoingInto] = useState<string | null>(null);

  const next = useMemo(
    () => ({ scene, scope, ...layoutFor(project, scene, shape, hot.getState().selected, settled) }),
    [scene, scope, shape, project, hot, settled],
  );
  const [shown, setShown] = useState(next);
  const shownNow = useRef(shown);
  const latest = useRef(next);
  latest.current = next;
  const show = useCallback((value: typeof next) => {
    shownNow.current = value;
    setShown(value);
  }, []);

  const fitted = useCallback(
    (value: typeof next, all = false) => {
      const start = value.scene.center ?? firstBox(value.scene, value.layout) ?? null;
      return fitCamera(
        frameOf(value.scene, value.layout),
        pane.current,
        all,
        // What's picked stays in sight, also when the code opens beside the picture.
        rect(value.layout, hot.getState().selected) ?? rect(value.layout, start) ?? undefined,
        value.scene.boxes.flatMap((box) => rect(value.layout, box.id) ?? []),
      );
    },
    [hot],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new picture starts a move
  useLayoutEffect(() => {
    const from = shownNow.current;
    if (from === next || busy.current) return;
    if (from.scene.key === next.scene.key) {
      const glide = next.redrawn && !calm && pane.current.width > 0;
      show(next);
      if (pane.current.width > 0 && (next.redrawn || !steered.current)) {
        void flow.setViewport(fitted(next), { duration: calm ? 0 : 260 });
        steered.current = false;
      }
      if (!glide) return;
      const mine = ++turn.current;
      setPhase('moving');
      const timer = setTimeout(() => mine === turn.current && setPhase('still'), 280);
      return () => clearTimeout(timer);
    }
    void travel(from);
  }, [next]);

  /** Into a box, or back out of it, so it's clear where the new picture is in the old one. */
  async function travel(from: typeof next) {
    const mine = ++turn.current;
    steered.current = false;
    if (calm || pane.current.width === 0) {
      show(latest.current);
      if (pane.current.width > 0) void flow.setViewport(fitted(latest.current));
      setPhase('still');
      return;
    }
    busy.current = true;
    const goal = latest.current;
    const way = direction(from.scope, goal.scope);
    const inward = way === 'in' && doorway(from.scope, goal.scope, new Set(from.layout.places.keys()), atlas);
    const outward =
      way === 'out' && doorway(goal.scope, from.scope, new Set(goal.layout.places.keys()), atlas);
    // The box someone goes through stays in sight the whole way: it grows until it's the sheet, or the
    // sheet closes up into it.
    const into = rect(from.layout, inward || null);
    const outOf = rect(goal.layout, outward || null);
    const door = (value: typeof next, id: string, at: Bounds): Door | null => {
      const box = value.scene.boxes.find((b) => b.id === id);
      return box ? { box, at, camera: cameraInto(at, pane.current), way: inward ? 'in' : 'out' } : null;
    };
    if (outOf && outward) setDoor(door(goal, outward, outOf));
    setGoingInto(inward || null);
    setPhase('leaving');
    const now = flow.getViewport();
    void flow.setViewport(
      into ? cameraInto(into, pane.current) : scaleCamera(now, pane.current, way === 'out' ? 0.62 : 1),
      { duration: LEAVE - 20 },
    );
    await wait(LEAVE);
    if (mine !== turn.current) return;
    const arrived = latest.current;
    const fit = fitted(arrived);
    const start = outward ? rect(arrived.layout, outward) : null;
    setDoor(into && inward ? door(from, inward, into) : null);
    void flow.setViewport(
      start ? cameraInto(start, pane.current) : scaleCamera(fit, pane.current, way === 'in' ? 0.8 : 1.12),
    );
    show({ ...arrived, arrived: new Set() });
    setPhase(start ? 'opening' : 'arriving');
    await wait(20);
    void flow.setViewport(fit, { duration: ARRIVE });
    await wait(ARRIVE);
    if (mine !== turn.current) return;
    busy.current = false;
    setDoor(null);
    setGoingInto(null);
    setPhase('still');
    // Something changed, or the person went on, while this was moving.
    if (latest.current.scene.key !== arrived.scene.key) void travel(shownNow.current);
    else if (latest.current !== arrived) show(latest.current);
  }

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const watch = new ResizeObserver(() => {
      const first = pane.current.width === 0;
      pane.current = { width: element.offsetWidth, height: element.offsetHeight };
      if (pane.current.width === 0 || busy.current) return;
      if (first || !steered.current) void flow.setViewport(fitted(shownNow.current));
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [flow, fitted]);

  const smooth = calm ? 0 : 200;
  const bring = useCallback(
    (id: string) => {
      const at = rect(shownNow.current.layout, id);
      const camera = at && reveal(at, flow.getViewport(), pane.current);
      if (camera) void flow.setViewport(camera, { duration: smooth });
    },
    [flow, smooth],
  );
  const focusBox = useCallback(
    (id: string, quietly = false) => {
      hot.setState({ selected: id, others: new Set() });
      bring(id);
      const target = quietly
        ? frame.current
        : frame.current?.querySelector<HTMLElement>(`[data-box="${CSS.escape(id)}"]`);
      target?.focus({ preventScroll: true });
    },
    [hot, bring],
  );
  useImperativeHandle(
    props.ref,
    () => ({
      fit: (all = true) => {
        steered.current = false;
        void flow.setViewport(fitted(shownNow.current, all), { duration: smooth });
      },
      zoom: (factor) => {
        steered.current = true;
        void flow.setViewport(scaleCamera(flow.getViewport(), pane.current, factor), { duration: smooth });
      },
      focus: focusBox,
      bring,
      wake: () => frame.current?.focus({ preventScroll: true }),
    }),
    [flow, fitted, smooth, focusBox, bring],
  );

  const selected = useHot((h) => h.selected);
  const tabStop =
    selected && shown.layout.places.has(selected)
      ? selected
      : (shown.scene.center ?? firstBox(shown.scene, shown.layout));
  const onKeyDown = (e: KeyboardEvent) => {
    const onPaper = e.target === frame.current;
    const boxId = onPaper
      ? selected
      : (e.target as HTMLElement).closest<HTMLElement>('[data-box]')?.dataset.box;
    const box = shown.scene.boxes.find((b) => b.id === boxId);
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (withCtrl(e) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
      const back = undoMove(project, shownNow.current.scene);
      if (!back) return;
      handled();
      show({ ...shownNow.current, layout: back.layout, arrived: new Set() });
      bring(back.box);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') {
      handled();
      onOut();
      return;
    }
    if (e.key === '+' || e.key === '=' || e.key === '-') {
      handled();
      steered.current = true;
      void flow.setViewport(scaleCamera(flow.getViewport(), pane.current, e.key === '-' ? 0.8 : 1.25), {
        duration: smooth,
      });
      return;
    }
    if (e.key === '0') {
      handled();
      void flow.setViewport(fitted(shownNow.current, true), { duration: smooth });
      return;
    }
    if (!box) {
      // Nothing is picked yet: start at the first box.
      if (onPaper && tabStop && (e.key.startsWith('Arrow') || e.key === 'Enter')) {
        handled();
        focusBox(tabStop);
      }
      return;
    }
    if (e.key.startsWith('Arrow')) {
      handled();
      const id = neighbor(shown, box.id, e.key as Arrow);
      if (id) focusBox(id);
    } else if (e.key === 'Enter') {
      handled();
      if (isDoor(box)) actions.enter(box.id);
      else actions.code(box.id);
    } else if (e.key === ' ' && !isDoor(box)) {
      handled();
      onPeek(box.id);
    } else if (e.key.toLowerCase() === 'c') {
      handled();
      onFrame();
    } else if (e.key.toLowerCase() === 'f' && !isDoor(box)) {
      handled();
      onFocusOn(box.id);
    }
  };

  // A box dragged by hand takes its wires along.
  const onNodesChange = useCallback(
    (changes: NodeChangeset<BoxNode>) => {
      for (const change of changes) {
        if (change.type !== 'position' || !change.position) continue;
        const layout = dragged(project, shownNow.current.scene, change.id, change.position);
        if (layout) show({ ...shownNow.current, layout, arrived: new Set() });
      }
    },
    [project, show],
  );

  const nodes = useKept(
    () =>
      shown.scene.boxes.map((box): BoxNode => {
        const size = shown.layout.sizes.get(box.id) ?? NO_SIZE;
        return {
          id: box.id,
          type: 'box',
          className: box.id === goingInto ? css.through : undefined,
          // The box an agent is in, with its name above it, lies over its neighbors.
          zIndex: live.boxes.has(box.id) || marked.boxes.get(box.id)?.some((m) => m.says) ? 4 : 0,
          position: shown.layout.places.get(box.id) ?? CORNER,
          ...size,
          // Sizes come from the words, so nothing has to be measured: not at first, and not on every move of a drag.
          measured: size,
          handles: NO_HANDLES,
          data: {
            box,
            size,
            fresh: shown.arrived.has(box.id),
            live: live.boxes.get(box.id),
            liveRows: box.rows.length > 0 && live.rows.size > 0 ? live.rows : undefined,
            marks: marked.boxes.get(box.id),
            rowMarks: box.rows.length > 0 && marked.rows.size > 0 ? marked.rows : undefined,
            tabStop: box.id === tabStop,
          },
        };
      }),
    (node) => node.id,
    sameNode,
    [shown, live, marked, tabStop, goingInto],
  );
  const picked = useMemo(
    () => shown.scene.boxes.find((box) => box.id === selected && !isDoor(box)),
    [shown, selected],
  );
  const pickedAt = rect(shown.layout, picked?.id ?? null);
  const wires = useKept(
    () => drawWires(shown.scene, shown.layout, shown.arrived),
    (drawn) => drawn.wire.id,
    sameWire,
    [shown],
  );
  const counted = !shown.scene.boxes.some((b) => b.look === 'full');

  const onMoveFrame = (to: Array<[string, Point]>, done: boolean) => {
    for (const [id, at] of to) {
      const layout = dragged(project, shownNow.current.scene, id, at);
      if (layout) shownNow.current = { ...shownNow.current, layout, arrived: new Set() };
      if (done) rememberMoved(project, shownNow.current.scene, id);
    }
    show(shownNow.current);
  };

  const [hover, setHover] = useState<{ wire: SceneWire; x: number; y: number } | null>(null);
  const onHover = useCallback(
    (wire: SceneWire | null, at?: Point) => {
      const box = frame.current?.getBoundingClientRect();
      hot.setState({ wire: wire?.id ?? null });
      setHover(wire && at && box ? { wire, x: at.x - box.left, y: at.y - box.top } : null);
    },
    [hot],
  );
  // A wire that goes away doesn't say so.
  const here = shown.scene.key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: clears when the picture changes
  useEffect(() => onHover(null), [here, onHover]);
  const names = useMemo(() => new Map(shown.scene.boxes.map((b) => [b.id, b.name])), [shown]);

  return (
    <div
      ref={frame}
      className={css.canvas}
      data-phase={phase}
      role="application"
      aria-label="Drawing of the code. Arrow keys follow the wires, Enter opens, Escape goes out."
      tabIndex={-1}
      data-first-focus
      onKeyDown={onKeyDown}
    >
      <ReactFlow<BoxNode>
        nodes={nodes}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(e, node) => {
          if (e.shiftKey) hot.setState((h) => pickAnother(h, node.id));
          else if (isDoor(node.data.box)) actions.enter(node.id);
          else actions.select(node.id);
        }}
        onNodeDoubleClick={(_, node) => !isDoor(node.data.box) && actions.code(node.id)}
        onNodeDragStart={(_, node) => {
          startMove(project, shownNow.current.scene, node.id);
          // Taking hold of a box takes no focus by itself, and Ctrl+Z should come here.
          if (!frame.current?.contains(document.activeElement)) frame.current?.focus({ preventScroll: true });
        }}
        onNodeDragStop={(_, node) => rememberMoved(project, shownNow.current.scene, node.id)}
        onPaneClick={() => actions.select(null)}
        onMoveStart={(event) => {
          if (event) steered.current = true;
          onHover(null);
        }}
        minZoom={ZOOM_MIN}
        maxZoom={ZOOM_MAX}
        nodeDragThreshold={5}
        nodesConnectable={false}
        nodesFocusable={false}
        elementsSelectable={false}
        disableKeyboardA11y
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        panActivationKeyCode={null}
        zoomActivationKeyCode={null}
        // Its credit is on the title block, with the rest of what a drawing says about itself.
        proOptions={PRO}
      >
        <Background
          id="dots"
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1.6}
          color="var(--dot)"
          bgColor="transparent"
        />
        <Background
          id="marks"
          variant={BackgroundVariant.Dots}
          gap={100}
          size={3}
          color="var(--dot)"
          bgColor="transparent"
        />
        <ViewportPortal>
          <Wires
            wires={wires}
            marks={marked.wires}
            counted={counted}
            onHover={visible ? onHover : undefined}
            onPick={onWire}
          />
        </ViewportPortal>
        <Frames place={`${project} ${shown.scene.key}`} layout={shown.layout} onMove={onMoveFrame} />
        {picked && pickedAt && <ToolsBeside box={pickedAt}>{tools(picked)}</ToolsBeside>}
      </ReactFlow>
      {door && <DoorView door={door} />}
      {hover && (
        <div
          className={css.says}
          style={{ left: hover.x, top: hover.y }}
          data-side={hover.x > pane.current.width - 260 ? 'left' : 'right'}
          aria-hidden="true"
        >
          {sayWire(hover.wire, names, atlas)}
        </div>
      )}
    </div>
  );
}

export function drawWires(scene: Scene, layout: Layout, arrived: ReadonlySet<string>): DrawnWire[] {
  const boxes = new Map(scene.boxes.map((b) => [b.id, b] as const));
  const all = scene.boxes.flatMap((b): Bounds[] => {
    const place = layout.places.get(b.id);
    const size = layout.sizes.get(b.id);
    return place && size ? [{ ...place, ...size }] : [];
  });
  const taken: Lane[] = [...layout.via.values()].flatMap((points) => {
    if (!stillClear(points, all)) return [];
    const [a, b] = [points[0], points.at(-1)];
    return a && b ? [{ y: a.y, left: a.x, right: b.x }] : [];
  });
  return scene.wires.flatMap((wire) => {
    const a = boxes.get(wire.from);
    const b = boxes.get(wire.to);
    const at = layout.places.get(wire.from);
    const to = layout.places.get(wire.to);
    const size = layout.sizes.get(wire.from);
    if (!a || !b || !at || !to || !size) return [];
    const out = pinOut(a, wire.fromPin, size);
    const into = pinIn(b, wire.toPin);
    const start = { x: at.x + out.x, y: at.y + out.y };
    // Ends at the back of the wedge, not under it.
    const end = { x: to.x + into.x - 4, y: to.y + into.y };
    let via = layout.via.get(wire.id) ?? [];
    if (!stillClear(via, all)) via = [];
    let back: Lane | undefined;
    if (wire.from === wire.to) back = { y: at.y - 18, left: end.x - 34, right: start.x + 34 };
    else if (goesBack(start, end)) {
      back = laneBack(start, end, all, taken);
      taken.push(back);
    } else if (via.length === 0) {
      const lane = laneThrough(start, end, all, taken);
      if (lane) {
        taken.push(lane);
        via = [
          { x: lane.left, y: lane.y },
          { x: lane.right, y: lane.y },
        ];
      }
    }
    // On the level part of a long wire, where the count is easy to read.
    const [a1, a2] = via.length > 1 ? via : [start, end];
    const mid = { x: ((a1?.x ?? 0) + (a2?.x ?? 0)) / 2, y: ((a1?.y ?? 0) + (a2?.y ?? 0)) / 2 };
    return [
      {
        wire,
        path: wirePath(start, end, via, back),
        middle: back ? { x: (back.left + back.right) / 2, y: back.y } : mid,
        color: kindColor(a.tint),
        fresh: arrived.has(wire.from) || arrived.has(wire.to),
      },
    ];
  });
}

function firstBox(scene: Scene, layout: Layout): string | undefined {
  const place = (b: SceneBox) => layout.places.get(b.id) ?? { x: 0, y: 0 };
  return [...scene.boxes].sort((a, b) => place(a).x - place(b).x || place(a).y - place(b).y)[0]?.id;
}
type Arrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
/** Left to what uses it, right to what it uses, up and down through the column it's in. */
export function neighbor(
  { scene, layout }: { scene: Scene; layout: Layout },
  from: string,
  key: Arrow,
): string | null {
  const at = layout.places.get(from);
  if (!at) return null;
  const place = (id: string) => layout.places.get(id) ?? { x: 0, y: 0 };
  if (key === 'ArrowRight' || key === 'ArrowLeft') {
    const right = key === 'ArrowRight';
    const ends = scene.wires
      .filter((w) => w.from !== w.to && (right ? w.from : w.to) === from)
      .map((w) => (right ? w.to : w.from))
      .sort((a, b) => place(a).y - place(b).y);
    if (ends[0]) return ends[0];
  }
  const others = scene.boxes.filter((b) => b.id !== from).map((b) => ({ id: b.id, p: place(b.id) }));
  const ahead = others.filter(({ p }) => {
    if (key === 'ArrowUp') return p.y < at.y;
    if (key === 'ArrowDown') return p.y > at.y;
    return key === 'ArrowRight' ? p.x > at.x + 40 : p.x < at.x - 40;
  });
  const vertical = key === 'ArrowUp' || key === 'ArrowDown';
  const far = (p: Point) =>
    vertical
      ? Math.abs(p.x - at.x) * 4 + Math.abs(p.y - at.y)
      : Math.abs(p.x - at.x) + Math.abs(p.y - at.y) * 2;
  return ahead.sort((a, b) => far(a.p) - far(b.p))[0]?.id ?? null;
}
