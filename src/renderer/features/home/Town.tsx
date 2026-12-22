/** The town as something to use: every building is a button, with its name on a sign in front. */
import { Folder, FolderOpen, PushPin, PushPinSlash, Trash } from '@phosphor-icons/react';
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RecentProject } from '../../../shared';
import { system } from '../../../shared';
import { useBackdrop } from '../../app/Backdrop';
import type { Field, TownProject } from '../../field';
import { pictureInks } from '../../field/inks';
import { TOWN_SIZE } from '../../field/town';
import { useAgents } from '../../state/agents';
import { sayFolder, useProject } from '../../state/project';
import { useTheme } from '../../styles/ThemeProvider';
import { cx, type MenuItem, RightClickMenu } from '../../ui';
import {
  findAgain,
  openRecent,
  pickAndOpen,
  setPinned,
  showDialog,
  showInExplorer,
  takeOff,
  useProjects,
} from './projects';
import css from './Town.module.css';
import { daysBetween, openedWhen } from './when';

/** The lot that waits for the very first project. */
const FREE: TownProject = { id: 'free-lot', name: '', files: 0, lot: 'free' };

export function menuFor(project: RecentProject): MenuItem[] {
  return [
    project.exists
      ? { label: 'Open', icon: FolderOpen, run: () => void openRecent(project) }
      : { label: 'Find the folder', icon: FolderOpen, run: () => void findAgain(project) },
    {
      label: project.pinned ? 'Take the pin out' : 'Pin to the top',
      icon: project.pinned ? PushPinSlash : PushPin,
      run: () => void setPinned(project, !project.pinned),
    },
    ...(project.exists
      ? [{ label: system.showInFolders, icon: Folder, run: () => void showInExplorer(project) }]
      : []),
    'divider',
    { label: 'Take it off the list', icon: Trash, run: () => void takeOff(project) },
  ];
}
export const whatHappened = (project: RecentProject) =>
  project.exists
    ? `Opened ${openedWhen(project.lastOpenedAt)}`
    : project.missing === 'drive'
      ? "Its drive isn't connected"
      : 'This folder moved';

/** Where a building stands, in pixels of the picture. `room` is what its sign may take. */
interface Place {
  id: string;
  left: number;
  top: number;
  width: number;
  ground: number;
  room: number;
}
type Box = { project: TownProject; box: DOMRect };

/** Asks the picture where its buildings are. */
function boxesIn(field: Field, ids: string[], width: number, height: number): Box[] {
  const direct = field as Field & { places?: () => Box[] };
  if (direct.places) return direct.places();
  const found = new Map<string, Box>();
  for (let y = height; y > height * 0.4 && found.size < ids.length; y -= 12) {
    for (let x = 6; x < width; x += 12) {
      const hit = field.projectAt(x, y);
      if (hit) found.set(hit.project.id, hit);
    }
  }
  return [...found.values()].sort((a, b) => a.box.x - b.box.x);
}
function placesFrom(boxes: Box[], width: number): Place[] {
  const centers = boxes.map(({ box }) => box.x + box.width / 2);
  return boxes.map(({ project, box }, i) => {
    const center = centers[i] ?? 0;
    const left = i === 0 ? center * 2 : center - (centers[i - 1] ?? 0);
    const right = i === boxes.length - 1 ? (width - center) * 2 : (centers[i + 1] ?? width) - center;
    return {
      id: project.id,
      left: box.x,
      top: box.y,
      width: box.width,
      ground: box.y + box.height,
      room: Math.min(Math.max(190, width * 0.11), Math.min(left, right) - 6),
    };
  });
}

export function Town() {
  const recent = useProject((s) => s.recent);
  const opening = useProjects((s) => s.opening);
  /** Projects an agent is still at. Their windows show it. */
  const busy = useAgents((s) =>
    Object.values(s.sessions)
      .flatMap(({ status, projectId }) =>
        projectId && (status === 'working' || status === 'starting') ? [projectId] : [],
      )
      .sort()
      .join('\n'),
  );
  const { field, setProjects } = useBackdrop();
  const { theme } = useTheme();
  const host = useRef<HTMLElement>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [near, setNear] = useState<string | null>(null);

  // The nine that matter most, in an order that has nothing to do with time. A building stays where
  // it is, however often its neighbors are opened.
  const inTown = useMemo(
    () => recent.slice(0, TOWN_SIZE).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    [recent],
  );
  const town = useMemo((): TownProject[] => {
    if (inTown.length === 0) return [FREE];
    const now = new Date();
    const atWork = busy.split('\n');
    return inTown.map((p) => ({
      id: p.id,
      name: p.name,
      files: p.fileCount,
      busy: atWork.includes(p.id),
      today: daysBetween(new Date(p.lastOpenedAt), now) === 0,
      pinned: p.pinned,
      lot: p.exists ? undefined : 'moved',
    }));
  }, [inTown, busy]);

  useEffect(() => setProjects(town), [town, setProjects]);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element || !field) return;
    // Told directly as well, so the places below belong to these buildings and not to the last ones.
    field.setProjects(town);
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      // After the picture has taken its new size.
      frame = requestAnimationFrame(() => {
        const { width, height } = element.getBoundingClientRect();
        if (width === 0) return;
        setSize({ width, height });
        setPlaces(
          placesFrom(
            boxesIn(
              field,
              town.map((p) => p.id),
              width,
              height,
            ),
            width,
          ),
        );
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [field, town]);

  const lit = opening?.id ?? near;
  useEffect(() => {
    field?.hover(lit);
    return () => field?.hover(null);
  }, [field, lit]);

  // Everything is placed in shares of the window, so interface scaling can't pull it apart.
  const x = (value: number) => `${(value / size.width) * 100}%`;
  const y = (value: number) => `${(value / size.height) * 100}%`;
  const { sky } = theme;
  const inks = { ...pictureInks(theme), '--sign': sky.town, '--sign-ink': sky.window } as CSSProperties;
  const shown = inTown.find((p) => p.id === near);
  const place = places.find((p) => p.id === near);
  // A crane or a flag stands higher than the building the picture tells about.
  const crowned = town.find((p) => p.id === near);
  const above = crowned?.lot ? 0 : crowned?.today ? size.height * 0.035 : crowned?.pinned ? 12 : 0;

  return (
    <nav ref={host} className={cx(css.town, 'on-frame')} style={inks} aria-label="Your projects">
      <ul>
        {places.map((at) => {
          const project = inTown.find((p) => p.id === at.id);
          if (!project && at.id !== FREE.id) return null;
          const wide = Math.max(at.width, at.room);
          const button = (
            <button
              type="button"
              className={css.plot}
              data-near={near === at.id || undefined}
              disabled={opening !== null}
              style={{
                left: x(at.left + at.width / 2 - wide / 2),
                width: x(wide),
                top: y(at.top),
                height: `calc(${y(at.ground - at.top)} + 9px + var(--board) + var(--legs))`,
              }}
              aria-label={
                project
                  ? `${project.name}. ${whatHappened(project)}. ${sayFolder(project.root)}`
                  : 'Open your first project'
              }
              onPointerEnter={() => setNear(at.id)}
              onPointerLeave={() => setNear((id) => (id === at.id ? null : id))}
              onFocus={() => setNear(at.id)}
              onBlur={() => setNear((id) => (id === at.id ? null : id))}
              onKeyDown={(e) => e.key === 'Escape' && setNear(null)}
              onClick={() => void (project ? openRecent(project) : pickAndOpen())}
            >
              <span className={css.sign}>{project?.name ?? 'Your first project'}</span>
            </button>
          );
          return (
            <li key={at.id}>
              {project ? <RightClickMenu items={() => menuFor(project)}>{button}</RightClickMenu> : button}
            </li>
          );
        })}
      </ul>
      {shown && place && (
        <div
          key={shown.id}
          className={css.card}
          aria-hidden="true"
          style={{
            left: `clamp(156px, ${x(place.left + place.width / 2)}, calc(100% - 156px))`,
            bottom: `calc(${y(size.height - place.top + above)} + 12px)`,
          }}
        >
          <strong>{shown.name}</strong>
          {crowned?.busy && <span className={css.busy}>An agent is working here</span>}
          <span className={css.folder}>{sayFolder(shown.root)}</span>
          <span>
            {whatHappened(shown)}
            {shown.exists && shown.fileCount > 0 && `, ${shown.fileCount.toLocaleString()} files`}
          </span>
        </div>
      )}
      {recent.length > 0 && (
        <button type="button" className={css.all} onClick={() => showDialog('list')}>
          {recent.length > inTown.length ? `All ${recent.length} projects` : 'All projects'}
        </button>
      )}
    </nav>
  );
}
