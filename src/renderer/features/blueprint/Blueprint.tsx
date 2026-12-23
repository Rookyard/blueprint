/** The blueprint: a drawing of what the code is made of and how it connects, that you can walk through. */
import { ReactFlowProvider } from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PRODUCT, type ProjectGraph, type SymbolId } from '../../../shared';
import { useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import { useHistory } from '../../state/history';
import { useProject } from '../../state/project';
import { Button, Empty, RightClickMenu, toast, Working } from '../../ui';
import { useFileList } from '../../workspace/file-list';
import type { ViewProps } from '../../workspace/registry';
import { goTo, retrace, useWorkspace, walkTo } from '../../workspace/store';
import { askAgent } from '../chat/public';
import { isUntidy, tidy } from './arrangements';
import css from './Blueprint.module.css';
import { BoxTools } from './BoxTools';
import { Canvas, type CanvasHandle } from './Canvas';
import { Drawer, type DrawerContent } from './Drawer';
import { useDifference } from './difference';
import { addFrame } from './Frames';
import { ListView } from './ListView';
import { useDrafts, useLive } from './live';
import { useMarked } from './marked';
import { boxMenu, paperMenu } from './menus';
import { type Atlas, atlasOf } from './model/atlas';
import { changedBoxes } from './model/changes';
import { buildScene, count, type SceneBox, type SceneWire } from './model/scene';
import {
  crumbsOf,
  doorway,
  outOf,
  PROJECT,
  type Scope,
  sayScope,
  scopeFor,
  scopeKey,
  settle,
} from './model/scope';
import { type OpenBlueprint, openBlueprint } from './open';
import { allPicked, makeHot, type Sheet, type SheetActions, SheetContext } from './sheet';
import { TitleBlock } from './TitleBlock';
import { Toolbar } from './Toolbar';

export interface BlueprintParams {
  /** A box, a file or an area (`area:src/lib`) to look at. Null shows the whole project. */
  focus: string | null;
  /** The places `focus` can't say: part of an area, or what changed. */
  scope?: Scope;
}
const placeIn = (params: BlueprintParams, atlas: Atlas): Scope =>
  params.scope ? settle(params.scope, atlas) : scopeFor(params.focus, atlas);
const paramsOf = (scope: Scope): BlueprintParams => {
  if (scope.at === 'box') return { focus: scope.id };
  if (scope.at === 'file') return { focus: scope.path };
  if (scope.at === 'area') return { focus: scope.area };
  return scope.at === 'project' ? { focus: null } : { focus: null, scope };
};

const nobody: ReadonlySet<string> = new Set();
/** A wire that waits for its second box. */
const ART = ['┌──────┐        ┌ ─ ─ ─ ┐', '│      ├───── ─ ─       ', '└──────┘        └ ─ ─ ─ ┘'].join('\n');

export function Blueprint(props: ViewProps<BlueprintParams>) {
  const project = useProject((s) => s.current);
  return <ProjectBlueprint key={project?.id ?? 'none'} {...props} />;
}

/**
 * The graph, standing still while nobody looks. Working out the picture of a big project takes a
 * moment, and it changes many times a second while the code is being read.
 */
const nothingRead: ProjectGraph = {
  version: 0,
  status: 'empty',
  files: {},
  symbols: {},
  wires: {},
  areas: [],
};
function useGraphWhile(visible: boolean): ProjectGraph {
  const held = useRef<ProjectGraph>(nothingRead);
  held.current = useGraph((s) => {
    if (!visible) return held.current;
    // The first drawing waits until everything was read once.
    return held.current === nothingRead && s.graph.status !== 'ready' ? nothingRead : s.graph;
  });
  return held.current;
}

function ProjectBlueprint({ params, tabId, visible }: ViewProps<BlueprintParams>) {
  const graph = useGraphWhile(visible);
  const project = useProject((s) => s.current);
  const moments = useHistory((s) => s.moments);
  const atlas = useMemo(() => atlasOf(graph), [graph]);
  const name = project?.name ?? '';

  const [place, setPlace] = useState<Scope>(() =>
    graph.status === 'empty' ? PROJECT : placeIn(params, atlas),
  );
  const cameFromHere = useWorkspace(({ trail }) => trail.places[trail.at - 1]?.type === 'blueprint');
  const [reach, setReach] = useState(1);
  const [opened, setOpened] = useState<ReadonlySet<string>>(nobody);
  const [extra, setExtra] = useState<ReadonlySet<SymbolId>>(nobody);
  const [asList, setAsList] = useState(false);
  const [drawer, setDrawer] = useState<DrawerContent | null>(null);
  const [hot] = useState(makeHot);
  const canvas = useRef<CanvasHandle>(null);
  const find = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  /** The mouse was used last. Then the keyboard stays on the drawing, so no hover card pops up. */
  const byHand = useRef(false);
  /** Put the keyboard on this box once it's on the sheet. */
  const landing = useRef<string | null>(null);

  const scope = useMemo(() => settle(place, atlas), [place, atlas]);
  const key = scopeKey(scope);
  const drafts = useDrafts(atlas, visible);
  const since = scope.at === 'changed' ? scope.since : null;
  const difference = useDifference(moments, since);
  const changed = useMemo(
    () => (since ? changedBoxes(moments, since, atlas, new Date(), difference) : undefined),
    [since, moments, atlas, difference],
  );
  const scene = useMemo(
    () => buildScene(atlas, scope, { reach, opened, extra, changed, drafts }),
    [atlas, scope, reach, opened, extra, changed, drafts],
  );
  const live = useLive(scene, atlas);
  const marked = useMarked(scene, atlas);
  const shape = `${reach} ${[...opened].join()} ${[...extra].join()}`;

  const now = useRef({ atlas, scope, scene });
  now.current = { atlas, scope, scene };

  /** What this blueprint was last asked to show, by another area or by itself. */
  const asked = useRef(params);
  const go = useCallback(
    (to: Scope, select: string | null = null, options: { asked?: boolean } = {}) => {
      const from = now.current.scope;
      if (scopeKey(from) !== scopeKey(to)) {
        if (!options.asked) {
          asked.current = paramsOf(to);
          walkTo(tabId, asked.current);
        }
        setReach(1);
        setOpened(nobody);
        setExtra(nobody);
      }
      setPlace(to);
      const pick = select ?? (to.at === 'box' ? to.id : null);
      hot.setState({ selected: pick, others: nobody, hovered: null, pin: null, wire: null });
      landing.current = pick;
      // The code beside the picture goes along to the new box, or closes when there's none.
      setDrawer((d) => (d && pick?.includes('#') ? { kind: 'box', id: pick } : null));
    },
    [hot, tabId],
  );
  const goOut = useCallback(() => {
    const at = now.current;
    const out = outOf(at.scope, at.atlas);
    if (!out) return;
    const next = buildScene(at.atlas, out);
    go(out, doorway(out, at.scope, new Set(next.boxes.map((b) => b.id)), at.atlas));
  }, [go]);
  // Another area asked for a place, or the person went back to one.
  useEffect(() => {
    if (asked.current === params) return;
    asked.current = params;
    setAsList(false);
    go(placeIn(params, now.current.atlas), null, { asked: true });
  }, [params, go]);
  // The code was still being read when this opened.
  const waiting = useRef(graph.status !== 'ready' && (params.focus !== null || params.scope !== undefined));
  useEffect(() => {
    if (!waiting.current || graph.status !== 'ready') return;
    waiting.current = false;
    go(placeIn(asked.current, atlas), null, { asked: true });
  }, [graph.status, atlas, go]);

  const actions = useMemo<SheetActions>(() => {
    const enter = (id: string) => {
      const { atlas: a, scope: at } = now.current;
      if (id.startsWith('area:')) go({ at: 'area', area: id });
      else if (id.startsWith('folder:')) {
        const area = at.at === 'area' || at.at === 'folder' ? at.area : a.graph.areas[0]?.id;
        if (area) go({ at: 'folder', area, folder: id.slice(7) });
      } else if (id.includes('#')) go({ at: 'file', path: a.box(id)?.path ?? id }, id);
      else go({ at: 'file', path: id });
    };
    return {
      enter,
      select: (id) => {
        hot.setState({ selected: id, others: nobody });
        if (id) {
          canvas.current?.focus(id, byHand.current);
          setDrawer((d) => (d ? { kind: 'box', id } : d));
        } else setDrawer((d) => (d?.kind === 'wire' ? null : d));
      },
      code: (id) => goTo(id.includes('#') ? { symbolId: id } : { path: id }),
      bring: (id) => {
        landing.current = id;
        hot.setState({ selected: id });
        setExtra((all) => new Set([...all, id]));
      },
      more: (id, side) => {
        const { atlas: a, scene: s } = now.current;
        const total = (side === 'in' ? a.usersOf(id) : a.usedIn(id)).length;
        // Too many for one picture: the drawer lists them all.
        if (total > 30 || s.boxes.find((b) => b.id === id)?.look === 'file') setDrawer({ kind: 'box', id });
        else if (now.current.scope.at === 'box') setOpened((all) => new Set([...all, `${id} ${side}`]));
        else go({ at: 'box', id });
      },
    };
  }, [go, hot]);
  const sheet = useMemo<Sheet>(() => ({ hot, actions, atlas }), [hot, actions, atlas]);

  // Keyboard and camera follow to the box that was asked for.
  useEffect(() => {
    const id = landing.current;
    if (!id || !visible || !scene.boxes.some((b) => b.id === id)) return;
    const inside = root.current?.contains(document.activeElement) || document.activeElement === document.body;
    const timer = setTimeout(() => {
      landing.current = null;
      if (inside) canvas.current?.focus(id, byHand.current);
    }, 520);
    return () => clearTimeout(timer);
  }, [scene, visible]);

  // The box that had the keyboard is gone after a move. The drawing takes over.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs after each move to another place
  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      if (document.activeElement === document.body) canvas.current?.wake();
    }, 420);
    return () => clearTimeout(timer);
  }, [key, visible]);

  useEffect(() => {
    if (!visible) return;
    const handle: OpenBlueprint = {
      find: () => find.current?.focus(),
      out: goOut,
      fit: () => canvas.current?.fit(),
      toggleList: () => setAsList((v) => !v),
      follow: (id) => {
        const { atlas: a, scene: s } = now.current;
        if (s.boxes.some((b) => b.id === id)) canvas.current?.bring(id);
        else if (a.box(id)) go(id.includes('#') ? { at: 'box', id } : { at: 'file', path: id });
      },
    };
    openBlueprint.current = handle;
    return () => {
      if (openBlueprint.current === handle) openBlueprint.current = null;
    };
  }, [visible, goOut, go]);

  const focusOn = useCallback((id: string) => go({ at: 'box', id }), [go]);
  const peek = useCallback(
    (id: string) => {
      hot.setState({ selected: id });
      setDrawer((d) => (d?.kind === 'box' && d.id === id ? null : { kind: 'box', id }));
    },
    [hot],
  );
  const frame = useCallback(
    (id?: string) => {
      const picked = allPicked(hot.getState());
      const here = new Set(now.current.scene.boxes.map((b) => b.id));
      const boxes = (id && !picked.includes(id) ? [id] : picked).filter((b) => here.has(b));
      if (boxes.length > 0) addFrame(`${project?.id ?? ''} ${now.current.scene.key}`, boxes);
    },
    [hot, project],
  );
  const onWire = useCallback((wire: SceneWire) => {
    const only = wire.links.length === 1 ? wire.links[0] : undefined;
    const site = only?.sites[0];
    const from = only && now.current.atlas.box(only.from);
    if (from && site) goTo({ path: from.path, range: site.range, saved: true });
    else setDrawer({ kind: 'wire', wire });
  }, []);
  const tools = useCallback(
    (box: SceneBox) => (
      <BoxTools
        id={box.id}
        focused={now.current.scope.at === 'box' && now.current.scope.id === box.id}
        onFocusOn={focusOn}
        onPeek={peek}
      />
    ),
    [focusOn, peek],
  );

  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuBox = menuFor ? scene.boxes.find((b) => b.id === menuFor) : undefined;
  const menu = menuBox
    ? boxMenu(menuBox, atlas, {
        enter: actions.enter,
        focusOn,
        peek,
        frame,
        scope,
        picked: allPicked(hot.getState()),
      })
    : paperMenu({
        fit: () => canvas.current?.fit(),
        out: outOf(scope, atlas) ? goOut : undefined,
        list: () => setAsList(true),
        tidy: () => {
          const undo = tidy(project?.id ?? '', scene);
          setRound((r) => r + 1);
          if (undo) {
            toast('The boxes are back in order.', {
              action: {
                label: 'Undo',
                run: () => {
                  undo();
                  setRound((r) => r + 1);
                },
              },
            });
          }
        },
        moved: isUntidy(project?.id ?? '', scene),
        scene,
        name: sayScope(scope, atlas, name),
        project: project?.id ?? '',
      });
  const [round, setRound] = useState(0);

  // The first drawing waits until the code is read. After that it keeps up with every change.
  const [everReady, setEverReady] = useState(graph.status === 'ready');
  if (!everReady && graph.status === 'ready') setEverReady(true);

  const crumbs = useMemo(() => crumbsOf(scope, atlas, name), [scope, atlas, name]);
  const connected = useAgents((s) => s.connected);

  if (!everReady) return <Reading />;
  if (Object.keys(graph.files).length === 0) {
    return <NothingToDraw />;
  }

  return (
    <SheetContext value={sheet}>
      <ReactFlowProvider>
        <div
          ref={root}
          data-place-root=""
          className={css.view}
          onPointerDownCapture={() => {
            byHand.current = true;
          }}
          onKeyDownCapture={() => {
            byHand.current = false;
          }}
        >
          <Toolbar
            crumbs={crumbs}
            scope={scope}
            atlas={atlas}
            reach={reach}
            onReach={setReach}
            onGo={go}
            onBack={cameFromHere ? () => retrace(-1) : undefined}
            asList={asList}
            onList={setAsList}
            findRef={find}
            moments={moments}
            agents={connected}
            elsewhere={live.elsewhere}
          />
          <div className={css.body}>
            <div className={css.stage}>
              {scene.boxes.length === 0 ? (
                <NothingHere scope={scope} onProject={() => go(PROJECT)} />
              ) : asList ? (
                <ListView
                  scope={scope}
                  atlas={atlas}
                  changed={changed}
                  onOut={goOut}
                  onShow={(id) => {
                    setAsList(false);
                    go({ at: 'box', id });
                  }}
                />
              ) : (
                <RightClickMenu items={menu}>
                  <div
                    className={css.paper}
                    onContextMenuCapture={(e) => {
                      const target = e.target as HTMLElement;
                      setMenuFor(target.closest<HTMLElement>('[data-box]')?.dataset.box ?? null);
                    }}
                  >
                    <Canvas
                      ref={canvas}
                      scope={scope}
                      scene={scene}
                      shape={`${shape} ${round}`}
                      settled={graph.status === 'ready'}
                      live={live}
                      marked={marked}
                      visible={visible}
                      onWire={onWire}
                      onOut={() => (drawer ? setDrawer(null) : goOut())}
                      onFocusOn={focusOn}
                      onPeek={peek}
                      onFrame={frame}
                      tools={tools}
                    />
                    <TitleBlock
                      scene={scene}
                      title={sayScope(scope, atlas, name)}
                      onZoom={(factor) => canvas.current?.zoom(factor)}
                      onFit={() => canvas.current?.fit()}
                      onList={() => setAsList(true)}
                    />
                  </div>
                </RightClickMenu>
              )}
            </div>
            {drawer && (
              <Drawer
                content={drawer}
                atlas={atlas}
                onClose={() => setDrawer(null)}
                onPick={(id) =>
                  scene.boxes.some((b) => b.id === id) ? actions.select(id) : go({ at: 'box', id })
                }
                onFocusOn={focusOn}
              />
            )}
          </div>
          <p className="visually-hidden" role="status">
            {`${sayScope(scope, atlas, name)}, ${count(scene.boxes.length, 'box', 'boxes')}${scene.hidden ? `, ${scene.hidden} more not shown` : ''}`}
          </p>
          <span hidden data-place={key} />
        </div>
      </ReactFlowProvider>
    </SheetContext>
  );
}

function Reading() {
  const progress = useGraph((s) => s.graph.progress);
  return (
    <div className={css.reading}>
      <Working kind="wire" label="Reading the code" />
      {progress && progress.total > 0 && (
        <p>
          {progress.done} of {count(progress.total, 'file')}
        </p>
      )}
    </div>
  );
}
/** No code it can read. An empty folder and a project in another language need different words. */
function NothingToDraw() {
  const hasFiles = useFileList((s) => s.paths.length > 0);
  return hasFiles ? (
    <Empty
      art={ART}
      title="No code to draw here"
      text="The blueprint reads TypeScript, JavaScript, Python, Go, Java and Swift, and this project has none of those yet. Its files, timeline, notes and agents all work without it."
    />
  ) : (
    <Empty
      art={ART}
      title="Nothing to draw yet"
      text="Every function becomes a box here, with wires to what it uses. Make a first file, or ask an agent to start something."
    >
      <Button onClick={() => askAgent()}>Ask an agent</Button>
    </Empty>
  );
}
function NothingHere({ scope, onProject }: { scope: Scope; onProject: () => void }) {
  if (scope.at === 'changed') {
    const today = scope.since.kind === 'today';
    return (
      <Empty
        art={ART}
        title={today ? 'No boxes changed today' : 'No boxes changed'}
        text="When you or an agent edits a function, it shows up here with what's connected to it."
      >
        <Button onClick={onProject}>Show the whole project</Button>
      </Empty>
    );
  }
  if (scope.at === 'file') {
    const { path } = scope;
    return (
      <Empty
        art={ART}
        title="No functions in this file"
        text={`${PRODUCT.name} draws functions, components, classes and values.`}
      >
        <Button onClick={() => goTo({ path })}>Open the file</Button>
      </Empty>
    );
  }
  return (
    <Empty title="Nothing here yet">
      <Button onClick={onProject}>Show the whole project</Button>
    </Empty>
  );
}
