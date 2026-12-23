/** The building site beside the questions of a new project, and the move that sets the building down in the town. */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { LanguageId } from '../../../../shared';
import { useMotion } from '../../../app/motion';
import { usePhase } from '../../../app/phase';
import { Field, type TownProject } from '../../../field';
import { pictureInks } from '../../../field/inks';
import { useProject } from '../../../state/project';
import { useTheme } from '../../../styles/ThemeProvider';
import type { Theme } from '../../../styles/themes';
import { asBuilding, inTown, placesFrom, signStyles } from '../../home/public';
import { forget } from './letters';
import css from './Site.module.css';
import { FILES, SiteScene } from './scene';

export interface Plan {
  /** The id the project will have. It decides what kind of building it is, here and in the town. */
  id: string;
  name: string;
  language: LanguageId | null;
  /** It starts with a small program that runs, and not with an empty folder. */
  baseplate: boolean;
  message: string;
  /** What has been answered so far. */
  settled: { name: boolean; place: boolean; language: boolean; baseplate: boolean; message: boolean };
}

/** The site that's on the screen now. It outlives its page, because it's the picture of the way to the town. */
interface Live {
  scene: SiteScene;
  field: Field;
  stage: HTMLElement;
  host: HTMLElement;
  theme: Theme;
  town: TownProject[];
  calm: boolean;
}
let live: Live | null = null;

/** The town as it will be with the new project in it. */
function townWith(plan: Plan): TownProject[] {
  const now = new Date();
  const others = useProject
    .getState()
    .recent.filter((project) => project.id !== plan.id)
    .map((project) => asBuilding(project, [], now));
  return inTown([{ id: plan.id, name: plan.name, files: FILES, today: true }, ...others]);
}
const close = ({ field, stage }: Live) => {
  field.setLayer(null);
  field.destroy();
  stage.remove();
};

/** Fills the box it's in. */
export function Site({ plan }: { plan: Plan }) {
  const host = useRef<HTMLDivElement>(null);
  const mine = useRef<Live | null>(null);
  const { theme } = useTheme();
  const motion = useMotion();
  const calm = motion.calm || !motion.liveArt;
  const recent = useProject((s) => s.recent);
  const latest = useRef({ plan, theme, calm });
  latest.current = { plan, theme, calm };

  useLayoutEffect(() => {
    const box = host.current;
    if (!box) return;
    const { plan, theme, calm } = latest.current;
    const stage = document.createElement('div');
    stage.className = css.stage ?? '';
    const canvas = document.createElement('canvas');
    stage.append(canvas);
    box.append(stage);
    let field: Field;
    try {
      field = new Field(canvas, { frame: stage, calm, seeThrough: true });
    } catch {
      // Without a canvas the questions are still there.
      stage.remove();
      return;
    }
    const town = townWith(plan);
    field.setProjects(town);
    const place = () => {
      const { left, top, right, bottom } = box.getBoundingClientRect();
      const from = field.pointFrom(left, top);
      const to = field.pointFrom(right, bottom);
      return { ...from, width: to.x - from.x, height: to.y - from.y };
    };
    // Once it's on its way to the town, the page may be gone.
    let known = { x: 0, y: 0, width: 1, height: 1 };
    const scene = new SiteScene(field, plan, theme, calm, () => {
      if (box.isConnected) known = place();
      return known;
    });
    const now: Live = { scene, field, stage, host: box, theme, town, calm };
    mine.current = now;
    live = now;
    if (import.meta.env.DEV) Object.assign(window, { blueprintSite: field });
    field.start();
    void document.fonts?.load?.("700 24px 'Recursive Variable'").then(
      () => {
        forget();
        scene.relearn();
      },
      () => {},
    );
    return () => {
      mine.current = null;
      if (scene.flying) return;
      if (live === now) live = null;
      close(now);
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the town is made from these
  useEffect(() => {
    const now = mine.current;
    if (!now || now.scene.flying) return;
    now.town = townWith(plan);
    now.field.setProjects(now.town);
  }, [recent, plan.id]);
  useLayoutEffect(() => {
    if (mine.current && !mine.current.scene.flying) mine.current.scene.setPlan(plan);
  }, [plan]);
  useEffect(() => {
    if (!mine.current) return;
    mine.current.theme = theme;
    mine.current.scene.setTheme(theme);
  }, [theme]);
  useEffect(() => {
    if (!mine.current) return;
    mine.current.calm = calm;
    mine.current.scene.setCalm(calm);
  }, [calm]);

  return useMemo(
    () => <div ref={host} data-site={plan.id} className={css.site} aria-hidden="true" />,
    [plan.id],
  );
}

const only = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock']);
/** Something over the whole window. Any key and any click goes to it, and to nothing below. */
function cover(name: string, skip: () => void) {
  const over = document.createElement('div');
  over.className = name;
  over.setAttribute('aria-hidden', 'true');
  const stop = new AbortController();
  const listen = { capture: true, signal: stop.signal };
  const key = (event: KeyboardEvent) => {
    if (only.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) skip();
  };
  window.addEventListener('keydown', key, listen);
  over.addEventListener('pointerdown', skip, listen);
  return {
    over,
    remove: () => {
      stop.abort();
      over.remove();
    },
  };
}

/** The names of the projects on their signs, where the home screen has them. */
function hangSigns(now: Live, over: HTMLElement) {
  const whole = document.createElement('div');
  whole.className = `${signStyles.town ?? ''} on-frame ${css.signs ?? ''}`;
  const { sky } = now.theme;
  const inks = { ...pictureInks(now.theme), '--sign': sky.town, '--sign-ink': sky.window };
  for (const [name, value] of Object.entries(inks)) whole.style.setProperty(name, value);
  over.append(whole);
  let hung = (_: TownProject) => false;
  const hang = () => {
    const places = placesFrom(now.field.places(), over.clientWidth);
    whole.replaceChildren(
      ...now.town.flatMap((project) => {
        const at = places.find((place) => place.id === project.id);
        if (!at || !hung(project)) return [];
        const sign = document.createElement('span');
        sign.className = signStyles.sign ?? '';
        sign.textContent = project.name;
        sign.style.left = `${at.left + at.width / 2}px`;
        sign.style.top = `${at.ground + 9}px`;
        sign.style.maxWidth = `${Math.max(at.width, at.room)}px`;
        return [sign];
      }),
    );
  };
  const watch = new ResizeObserver(() => hang());
  watch.observe(over);
  return {
    show: (which: (project: TownProject) => boolean) => {
      hung = which;
      hang();
    },
    leave: () => whole.setAttribute('data-gone', ''),
    stop: () => watch.disconnect(),
  };
}

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** An open project still has to come up behind the picture. It never takes this long, so nobody waits longer. */
const COMES_UP = 1500;
/** With another project open before, the workspace is there all the time, and only changes. */
const CHANGES = 450;
function comesUp(): Promise<void> {
  if (usePhase.getState().covered) return wait(CHANGES);
  let stop = () => {};
  const there = new Promise<void>((done) => {
    stop = usePhase.subscribe((s) => s.covered && done());
  });
  return Promise.race([there, wait(COMES_UP)]).finally(() => stop());
}

/**
 * From the site to the town on the home screen, where the building is set down, and in through its door.
 * `ready` ends when the project is open behind the picture. Resolves when nothing of the picture is left.
 * When `ready` fails, the picture goes back to the questions, and it resolves too: whoever made the project
 * knows what went wrong.
 */
export async function setDown({ plan, ready }: { plan: Plan; ready: Promise<unknown> }): Promise<void> {
  const now = live;
  if (!now || document.hidden) {
    await ready.catch(() => {});
    return;
  }
  const open = ready.then(comesUp);
  const there = open.then(
    () => true,
    () => false,
  );
  for (const project of now.town) if (project.id === plan.id) project.name = plan.name;
  now.scene.setPlan(plan);
  if (now.calm) return fade(now, there);

  const { field, scene, stage, host } = now;
  const { over, remove } = cover(css.flight ?? '', () => scene.skip());
  const signs = hangSigns(now, over);
  // What the questions leave free is a clean sheet, until the picture has the whole window.
  const under = document.createElement('div');
  under.className = css.under ?? '';
  const flies = scene.fly(open, (beat) => {
    if (beat === 'covered') under.remove();
    if (beat === 'signs') signs.show((project) => project.id !== plan.id);
    if (beat === 'sign') signs.show(() => true);
    if (beat === 'in') signs.leave();
  });
  // Drawn once with the questions still free, so nothing flashes when it moves over them.
  field.step(0.01);
  over.prepend(stage);
  host.setAttribute('data-away', '');
  document.body.append(under, over);
  // Nobody watches a window that's hidden, and its clock stands still.
  const hidden = () => {
    if (document.hidden) void there.then((works) => scene.end(works));
  };
  document.addEventListener('visibilitychange', hidden);
  const arrived = await flies;
  document.removeEventListener('visibilitychange', hidden);
  signs.stop();
  if (!arrived && host.isConnected) {
    host.removeAttribute('data-away');
    host.append(stage);
    field.setLayer(scene);
  } else {
    if (live === now) live = null;
    close(now);
  }
  under.remove();
  remove();
}

/** The same without movement: the town comes up with the building in it, and goes when the project is there. */
async function fade(now: Live, there: Promise<boolean>): Promise<void> {
  const { over, remove } = cover(`${css.flight ?? ''} ${css.fades ?? ''}`, () => {});
  const stage = document.createElement('div');
  stage.className = css.stage ?? '';
  const canvas = document.createElement('canvas');
  stage.append(canvas);
  over.append(stage);
  document.body.append(over);
  const field = new Field(canvas, { frame: stage, calm: true });
  field.setProjects(now.town);
  field.setSky(now.theme.sky);
  field.start();
  const signs = hangSigns(now, over);
  signs.show(() => true);
  // Long enough to see what it is, however quick the computer is.
  await Promise.all([there, wait(900)]);
  over.setAttribute('data-gone', '');
  await wait(260);
  signs.stop();
  field.destroy();
  remove();
}
