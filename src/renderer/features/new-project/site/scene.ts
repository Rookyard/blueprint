/**
 * Draws the building site on a `Field`, and takes it to the town. The site is the project's own lot on the
 * home screen, seen from near: the same sky, hills and building, drawn by the same code. So the way there is
 * only a camera that moves back, and its last picture is the home screen's, dot for dot.
 */
import type { Field, Layer, LayerFrame, TownProject } from '../../../field';
import { Dots, type Ink, ink, mix, threshold } from '../../../field/dots';
import { contrast } from '../../../field/inks';
import { drawBird } from '../../../field/sky';
import {
  type Building,
  type CranePose,
  closer,
  craneIn,
  doorOf,
  drawBeside,
  drawBuilding,
  drawCrane,
  mastOf,
  topOf,
  unitsOf,
} from '../../../field/town';
import type { Theme } from '../../../styles/themes';
import { drawLetter, drawPerson, drawReader, isBeam, isJoint, type Pose, roomOf } from './art';
import type { Plan } from './index';
import { type Lettering, setLetters } from './letters';
import {
  ANSWERS,
  ARRIVES,
  answersIn,
  approach,
  BACK,
  BEATS,
  builtOf,
  clamp,
  easeBoth,
  easeIn,
  easeOut,
  goalsFor,
  grow,
  hangsAt,
  hurryFor,
  LEAVES,
  lerp,
  type Material,
  nothing,
  type Parts,
  same,
  spreadAt,
  standsAt,
  TRIP,
  TRIPS,
  type View,
  viewIn,
  viewOut,
} from './score';

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** What a new project counts as in the town, until its files are counted. */
export const FILES = 4;
/** Each dot of the building, before it gets its ink. */
const WALL = 1;
const LIGHT = 2;
const DARK = 3;
const CLASSES = { town: WALL, window: LIGHT, ground: DARK };
const DROPS = 170;
/** How long dust hangs in the air. */
const DUST = 460;
/** From here on it's the site's strip in a small window, and the crane may reach out of it. */
const LOW = 110;
/** How far the building hangs over its lot, in its own units. */
const HANGS = 6;

const hexOf = (color: Ink) =>
  `#${[color & 255, (color >>> 8) & 255, (color >>> 16) & 255].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
/** The first ink that can be told from the ones behind it. */
function clearOn(behind: Ink[], inks: Ink[], least: number): Ink {
  const worst = (color: Ink) => Math.min(...behind.map((other) => contrast(hexOf(color), hexOf(other))));
  return inks.find((color) => worst(color) >= least) ?? inks.toSorted((a, b) => worst(b) - worst(a))[0] ?? 0;
}

interface Flight {
  time: number;
  /** Is the project open behind the picture? */
  ready: boolean;
  failed: boolean;
  hurried: boolean;
  /** Milliseconds since the picture began to go away, for someone who skipped it. */
  leaving: number;
  from: { hook: number; rope: number };
  over: boolean;
  /** Called with false when it went back to the questions. */
  done: (there: boolean) => void;
  onBeat: (beat: 'covered' | 'signs' | 'sign' | 'in') => void;
  told: Set<string>;
}

export class SiteScene implements Layer {
  private parts: Parts = nothing();
  /** Pieces the crane has brought, and how much of that has grown into a building. */
  private landed = 0;
  private stands = 0;
  private trip = -1;
  private wall: { material: Material; hue: number | null };
  private wallBefore: { material: Material; hue: number | null } | null = null;
  private turned = 1;
  private lettering: Lettering | null = null;
  private letterKey = '';
  private since: number[] = [];
  private board = 0;
  private arm: { hook: number; rope: number } | null = null;
  private person: { x: number; walks: boolean; left: boolean } | null = null;
  private disturbed = -9000;
  private dust: Array<{ x: number; up: number; half: number; since: number }> = [];
  private clock = 0;
  private view: View = { zoom: 1, at: 0, down: 0 };
  private looked = '';
  private stencil = new Dots(1, 1);
  private flight: Flight | null = null;
  private spread = 0;
  private inks: ReturnType<typeof this.makeInks> | null = null;

  constructor(
    readonly field: Field,
    private plan: Plan,
    private theme: Theme,
    private calm: boolean,
    /** Where the site is in the picture, in CSS pixels. */
    private place: () => Rect,
  ) {
    this.wall = builtOf(plan.settled.language ? plan.language : null);
    field.setSky(theme.sky);
    if (calm) this.settle();
    field.setLayer(this);
  }

  setPlan(plan: Plan) {
    const wall = builtOf(plan.settled.language ? plan.language : null);
    if (wall.material !== this.wall.material || wall.hue !== this.wall.hue) {
      if (this.parts.walls > 0 && !this.calm) {
        this.wallBefore = this.wall;
        this.turned = 0;
      }
      // Taking the language back takes the walls off as they are.
      if (plan.settled.language || this.parts.walls === 0) this.wall = wall;
    }
    this.plan = plan;
    if (this.calm) this.settle();
    this.field.setLayer(this);
  }
  setTheme(theme: Theme) {
    if (theme === this.theme) return;
    this.theme = theme;
    this.inks = null;
    this.field.setSky(theme.sky, { wipe: 'spread', ms: 760 });
  }
  setCalm(calm: boolean) {
    this.calm = calm;
    this.field.setCalm(calm);
    if (calm) this.settle();
  }
  /** Everything where it belongs, without the way there. */
  private settle() {
    this.parts = goalsFor(this.plan);
    this.landed = answersIn(this.plan);
    this.stands = this.landed;
    this.trip = -1;
    this.turned = 1;
    this.since = this.since.map(() => DROPS);
    this.arm = null;
  }
  /** Fonts that came later than the first letters. */
  relearn() {
    this.letterKey = '';
    this.field.setLayer(this);
  }
  get flying() {
    return this.flight !== null;
  }
  /** Is everything there that the answers ask for? */
  get settled() {
    return (
      same(this.parts, goalsFor(this.plan)) &&
      this.stands === answersIn(this.plan) &&
      this.trip < 0 &&
      this.turned >= 1 &&
      this.since.every((ms) => ms >= DROPS)
    );
  }

  /** Off to the town. Ends when nothing of the picture is left, or when it's back at the questions. */
  fly(ready: Promise<unknown>, onBeat: Flight['onBeat']): Promise<boolean> {
    return new Promise((done) => {
      const flight: Flight = {
        time: 0,
        ready: false,
        failed: false,
        hurried: false,
        leaving: -1,
        from: this.arm ?? { hook: 0, rope: 0 },
        over: false,
        done,
        onBeat,
        told: new Set(),
      };
      this.flight = flight;
      // The bird doesn't wait for the building to come up to it.
      if (this.clock - this.disturbed > 8500) this.disturbed = this.clock;
      ready.then(
        () => {
          flight.ready = true;
        },
        () => {
          flight.failed = true;
        },
      );
      this.field.setLayer(this);
    });
  }
  /** Straight to the end. Until the project is open, that's the town with a light that blinks. */
  skip() {
    if (this.flight) this.flight.hurried = true;
  }
  /** Ends it at once, for a window that nobody can see. */
  end(there: boolean) {
    const { flight } = this;
    if (!flight || flight.over) return;
    flight.over = true;
    this.flight = null;
    this.spread = 0;
    flight.done(there);
  }
  get beat() {
    return this.flight?.time ?? 0;
  }

  resting = () => !this.flight && this.settled && this.dust.length === 0 && this.clock > 400;

  move = (delta: number) => {
    this.clock += delta;
    const { field, plan, flight } = this;
    const own = field.building(plan.id);
    if (!own) return;
    this.build(flight ? delta * 3 : delta);
    if (flight) this.moveFlight(flight, delta);
    this.dust = this.dust.filter((d) => {
      d.since += delta;
      return d.since < DUST;
    });
    this.view = this.viewNow(own);
    const { zoom, at, down } = this.view;
    const { width, height } = field.measure();
    const key = [zoom, at, down, width, height, own.x, own.width].join();
    if (key === this.looked) return;
    this.looked = key;
    field.look({ zoom, x: own.x + own.width / 2, at, down, without: plan.id });
    const box = this.box();
    const side = mastOf(own).way < 0 ? 0.82 : 0.18;
    const site = (box.x + box.width * side) / width;
    field.placeSun(lerp(0.76, site, flight && flight.time >= BEATS.in ? 0 : this.nearness(own)));
  };

  private build(delta: number) {
    const { plan, flight } = this;
    const goals = goalsFor(plan);
    if (flight) Object.assign(goals, { stakes: 0, scaffold: 0, walls: 1, flag: 0 });
    this.parts = grow(this.parts, goals, delta);
    if (this.parts.walls === 0) this.wall = builtOf(plan.settled.language ? plan.language : null);
    if (this.turned < 1) this.turned = Math.min(1, this.turned + delta / 700);
    this.since = this.since.map((ms) => ms + delta);
    const wanted = flight ? ANSWERS : answersIn(plan);
    if (flight || this.landed > wanted) {
      this.landed = wanted;
      this.trip = -1;
    }
    if (this.landed < wanted) {
      if (this.trip < 0) {
        this.trip = 0;
        this.disturbed = this.clock;
      }
      this.trip += (delta / TRIP) * hurryFor(wanted - this.landed);
      if (this.trip >= 1) {
        this.landed++;
        this.trip = this.landed < wanted ? 0 : -1;
        this.dust.push({ x: 0.5, up: standsAt(this.landed - 1), half: 0.34, since: 0 });
      }
    }
    const step = delta / (this.landed > this.stands ? 260 : 130);
    this.stands = approach(this.stands, this.landed, step);
  }

  private moveFlight(flight: Flight, delta: number) {
    if (flight.failed) {
      flight.time -= delta * BACK;
      if (flight.time <= 0) this.end(false);
      return;
    }
    if (flight.hurried && flight.ready) {
      if (flight.leaving < 0) {
        flight.leaving = 0;
        flight.onBeat('covered');
        flight.onBeat('in');
      }
      flight.leaving += delta;
      if (flight.leaving >= LEAVES) this.end(true);
      return;
    }
    const before = flight.time;
    let next = before + delta * (flight.hurried ? 4 : 1);
    if (!flight.ready) next = Math.min(next, BEATS.in);
    flight.time = next;
    if (before < BEATS.lands && next >= BEATS.lands) this.dust.push({ x: 0.5, up: 0, half: 0.5, since: 0 });
    for (const beat of ['covered', 'signs', 'sign', 'in'] as const) {
      if (next < BEATS[beat] || flight.told.has(beat) || (beat === 'in' && !flight.ready)) continue;
      flight.told.add(beat);
      flight.onBeat(beat);
    }
    if (next >= BEATS.inside) this.end(true);
  }

  // Where things are

  private box(): Rect {
    const { size, width, height } = this.field.measure();
    const { x, y, width: w, height: h } = this.place();
    const left = Math.round(x / size);
    const top = Math.round(y / size);
    return {
      x: left,
      y: top,
      width: Math.min(width - left, Math.ceil(w / size)),
      height: Math.min(height - top, Math.ceil(h / size)),
    };
  }
  /** How the lot is seen from the site, so that it fits into its part of the page. */
  private siteView(own: Building): View {
    const { ground } = this.field.measure();
    const box = this.box();
    const bottom = box.y + box.height;
    const row = bottom >= ground + 20 ? ground : Math.round(box.y + box.height * 0.7);
    const room = row - box.y;
    const top = topOf(own);
    const fits = [(box.width * 0.42) / own.width, (room * (room > LOW ? 0.62 : 0.78)) / top, 9];
    if (room > LOW) fits.push((room * 0.9) / (top + 13 * own.scale));
    return {
      zoom: Math.max(1.2, Math.min(...fits)),
      at: Math.round(box.x + box.width / 2),
      down: row - ground,
    };
  }
  private viewNow(own: Building): View {
    const site = this.siteView(own);
    const { flight } = this;
    if (!flight) return site;
    const home = own.x + own.width / 2;
    if (flight.time < BEATS.in) return viewOut(flight.time, site, home);
    const door = doorOf(own);
    const wide = { ...door, x: door.x + door.width / 2 - own.width / 2 };
    return viewIn(flight.time, this.field.measure(), wide, home);
  }
  /** 1 at the site, 0 in the town. */
  private nearness(own: Building): number {
    if (!this.flight) return 1;
    if (this.flight.time >= BEATS.in) return 0;
    return clamp((this.view.zoom - 1) / Math.max(0.01, this.siteView(own).zoom - 1));
  }

  // The picture

  private makeInks(frame: LayerFrame) {
    const { inks } = frame;
    const { town, window: light, ground, cloud, far, bands } = inks;
    const horizon = bands.at(-1) ?? 0;
    const plain = this.theme.id === 'contrast';
    const hue = (index: number | null) =>
      index === null ? null : ink(this.theme.agents[index] ?? '#808080');
    const paper = clearOn([horizon, bands[1] ?? horizon], [cloud, light, town], 1.35);
    return {
      ...inks,
      hue,
      plain,
      joint: mix(town, horizon, plain ? 0.7 : 0.3),
      ghost: clearOn([horizon, bands.at(-2) ?? horizon], [town, cloud, light], 1.6),
      fence: clearOn([far, ground], [cloud, light, town], 1.7),
      post: clearOn([ground], [town, mix(ground, light, 0.4), light], 1.25),
      concrete: mix(ground, clearOn([ground], [cloud, light, town], 2), 0.62),
      wood: mix(town, light, plain ? 0.5 : 0.42),
      glass: mix(town, horizon, plain ? 0.35 : 0.42),
      shine: mix(town, horizon, plain ? 0.35 : 0.66),
      skin: mix(light, town, plain ? 0 : 0.3),
      paper,
      ink: contrast(hexOf(paper), hexOf(town)) > 2 ? town : ground,
    };
  }

  draw = (frame: LayerFrame) => {
    const { dots, ground: homeGround } = frame;
    const own = this.field.building(this.plan.id);
    if (!own) return;
    this.inks ??= this.makeInks(frame);
    const inks = this.inks;
    const { view, flight, parts } = this;
    const time = this.calm ? 0 : frame.time;
    const ground = homeGround + Math.round(view.down);
    const middle = own.x + own.width / 2;
    const b = closer(own, view.zoom, view.at + (own.x - middle) * view.zoom);
    const u = b.scale;
    const near = this.nearness(own);
    /** Things that only belong to the site go away on the way to the town. */
    const decor = flight ? clamp((near - 0.05) * 1.7) : 1;
    const hung = flight ? hangsAt(flight.time) : 0;
    const lift = Math.round(hung * HANGS * u);
    const sway = Math.round(Math.sin(this.clock / 330) * 0.3 * u * hung);
    const goneIn = flight !== null && flight.time >= BEATS.in;

    if (decor > 0) this.drawFence(dots, b, own, ground, decor);
    const pose = this.crane(b, time, near, hung, lift);
    if (decor > 0) this.drawBirdOnCrane(dots, b, ground, pose, decor);
    drawCrane(dots, b, ground, inks, pose);
    const lit = flight ? easeOut((flight.time - BEATS.light) / 300) : 0;
    const usual = this.field.usualLights() * lit;
    this.drawTrees(dots, b, ground, near, usual);
    if (decor > 0) this.drawPlate(dots, b, ground, decor);
    this.drawHouse(dots, { ...b, x: b.x + sway }, ground - lift, { time, usual, near, goneIn });
    if (flight && !goneIn) this.field.smoke(b, ground, lit);
    if (hung > 0 || (flight && flight.time < BEATS.lowers)) this.drawSling(dots, b, ground, pose, lift, sway);
    if (decor > 0) {
      this.drawScaffold(dots, b, ground, decor);
      this.drawStakes(dots, b, ground, decor);
      this.drawPile(dots, b, ground, pose, decor);
      this.drawWorker(dots, b, ground, frame.delta, near, decor);
      this.drawSign(dots, b, ground, near, decor, frame.delta);
    }
    if (!flight && parts.letter > 0 && parts.letter < ARRIVES) this.drawFlyingLetter(dots, b, ground);
    this.drawDust(dots, b, ground, near);
  };

  /** What stands in the town, but closer and only as far as it's built. */
  private drawHouse(
    dots: Dots,
    b: Building,
    ground: number,
    { time, usual, near, goneIn }: { time: number; usual: number; near: number; goneIn: boolean },
  ) {
    const { inks, parts, flight, view } = this;
    if (!inks) return;
    const { width, height, data } = dots;
    if (this.stencil.width !== width || this.stencil.height !== height)
      this.stencil = new Dots(width, height);
    const { stencil } = this;
    const u = b.scale;
    const waiting = flight !== null && !flight.ready && flight.time >= BEATS.in;
    const project: TownProject = { id: this.plan.id, name: '', files: FILES, busy: waiting };
    stencil.data.fill(0);
    drawBuilding(stencil, { ...b, project, beside: [] }, ground, CLASSES, time, 1, false, usual);

    const fine = clamp((view.zoom - 1.3) / 1.5);
    const top = topOf(b);
    const room = roomOf(b, near);
    const done = this.stands >= ANSWERS;
    // A window someone reads at needs a wall around it, also when it's the first thing that's there.
    const least = easeOut(parts.letter / ARRIVES) * (room.up + room.height + u);
    const built = done ? Number.POSITIVE_INFINITY : Math.max(standsAt(this.stands) * top, least);
    const clad = parts.walls >= 1 ? Number.POSITIVE_INFINITY : easeBoth(parts.walls) * (top + u * 8);
    const turn = this.turned >= 1 ? Number.POSITIVE_INFINITY : easeBoth(this.turned) * (top + u * 8);
    const tint = (hue: number | null) => {
      const color = inks.hue(hue);
      return color === null || inks.plain ? inks.town : mix(inks.town, color, 0.4 * fine);
    };
    const now = { ...this.wall, ink: tint(this.wall.hue) };
    const before = this.wallBefore ? { ...this.wallBefore, ink: tint(this.wallBefore.hue) } : now;
    const joints = [now, before].map(({ ink }) => mix(ink, inks.joint, 0.62));
    const ghost = flight ? 0 : easeOut(this.stands * 1.4 + (this.plan.name.trim() ? 0.7 : 0));
    const wide = Math.ceil(12 * u);
    const [x0, x1] = [Math.max(1, b.x - wide), Math.min(width - 1, b.x + b.width + wide)];
    const [y0, y1] = [Math.max(1, ground - Math.ceil(top + 14 * u)), Math.min(height, ground)];
    const cells = stencil.data;
    // At its real size there's nothing to tell apart.
    const plainly = fine <= 0 && done && clad === Number.POSITIVE_INFINITY;
    for (let y = y0; y < y1; y++) {
      const up = ground - 1 - y;
      for (let x = x0; x < x1; x++) {
        const i = y * width + x;
        const kind = cells[i];
        if (!kind) continue;
        if (plainly) {
          data[i] = kind === WALL ? inks.town : kind === LIGHT ? inks.window : inks.ground;
          continue;
        }
        const edge = !cells[i - 1] || !cells[i + 1] || !cells[i - width];
        if (up >= built) {
          if (edge && (x + y) % 4 < 2 && threshold(x, y) < ghost) data[i] = inks.ghost;
          continue;
        }
        const soft = threshold(x, y) * u;
        const across = x - b.x + 4096;
        if (up + soft >= clad) {
          if (kind === WALL && (edge || isBeam(across, up, u))) data[i] = inks.town;
          continue;
        }
        if (kind === LIGHT) data[i] = inks.window;
        else if (kind === DARK) data[i] = inks.ground;
        else {
          const which = up + soft < turn ? 0 : 1;
          const wall = which ? before : now;
          const joint = !edge && threshold(x, y) < fine && isJoint(wall.material, across, up, u);
          data[i] = joint ? (joints[which] ?? wall.ink) : wall.ink;
        }
      }
    }
    const covered = (up: number) => up < Math.min(built, clad);
    if (fine > 0.5) {
      const bar = Math.max(1, Math.round(u * 0.22));
      for (const win of b.windows) {
        const up = b.height - win.y - b.pane;
        if (!covered(up + b.pane) || b.pane < 7) continue;
        const [x, y] = [b.x + win.x, ground - up - b.pane];
        const half = Math.round((b.pane - bar) / 2);
        // Unlit glass shows a bit of sky.
        if (this.stencil.data[(y + 1) * width + x + 1] === DARK) {
          dots.rect(x, y, b.pane, b.pane, inks.glass);
          for (let i = 0; i < b.pane; i++) {
            const from = Math.round(b.pane * 0.95) - i;
            dots.rect(
              x + Math.max(0, from),
              y + i,
              Math.min(b.pane - Math.max(0, from), b.pane * 0.28),
              1,
              inks.shine,
            );
          }
        }
        dots.rect(x + half, y, bar, b.pane, now.ink);
        dots.rect(x, y + half, b.pane, bar, now.ink);
        dots.rect(x - bar, y + b.pane, b.pane + bar * 2, bar, joints[0] ?? inks.joint);
      }
    }
    if (parts.letter >= ARRIVES && near > 0.12 && !goneIn) {
      const frame = Math.max(1, Math.round(u * 0.3));
      const [x, y] = [b.x + Math.round(room.x), ground - Math.round(room.up + room.height)];
      const rim = mix(now.ink, inks.window, 0.42);
      dots.rect(x - frame * 2, y - frame * 2, room.width + frame * 4, room.height + frame * 4, now.ink);
      dots.rect(x - frame, y - frame, room.width + frame * 2, room.height + frame * 2, rim);
      dots.rect(x - frame * 2, y + room.height + frame, room.width + frame * 4, frame, rim);
      const colors = { light: inks.window, person: inks.town, paper: inks.plain ? inks.town : inks.cloud };
      drawReader(dots, room, { x: b.x, ground }, this.calm ? 0 : this.clock, colors);
    }
    // The light over the door goes on when it stands. While nobody is in yet, it blinks.
    if (flight && flight.time >= BEATS.light) {
      const door = doorOf(b);
      const on = waiting ? Math.floor(this.clock / 420) % 2 === 0 : true;
      dots.rect(
        b.x + Math.round(door.x),
        ground - Math.round(door.up) - Math.round(door.height),
        Math.round(door.width),
        Math.round(door.height),
        on ? inks.window : inks.ground,
      );
    }
    if (parts.flag > 0) this.drawFlag(dots, b, ground, done ? null : built, time);
  }

  private drawFlag(dots: Dots, b: Building, ground: number, built: number | null, time: number) {
    const { inks, parts } = this;
    const color = inks?.hue(this.wall.hue);
    if (!inks || color === null || color === undefined) return;
    const u = b.scale;
    // On the highest dot of the wall at that place.
    const x = b.x + Math.round(b.width * (mastOf(b).way > 0 ? 0.58 : 0.34));
    let foot = 0;
    for (let y = Math.max(0, Math.round(ground - topOf(b) - 9 * u)); y < ground; y++) {
      if (!this.stencil.data[y * dots.width + x]) continue;
      foot = ground - y - 1;
      break;
    }
    // The arms of a mill go by, and nobody puts a flag on those.
    foot = Math.min(foot, built ?? foot, topOf(b) - 1);
    const long = Math.round(easeOut(parts.flag) * 6.5 * u);
    const pole = Math.max(1, Math.round(u * 0.28));
    dots.rect(x, ground - foot - long, pole, long + 2, inks.town);
    const [wide, high] = [Math.round(5.6 * u), Math.max(3, Math.round(3 * u))];
    const wave = this.calm ? 0 : time / 210;
    for (let i = 0; i < wide; i++) {
      const down = Math.round(Math.sin(wave - i / (1.3 * u)) * Math.min(1, i / u) * 0.45 * u);
      const top = ground - foot - long + down;
      const share = clamp((parts.flag - 0.4) * 2.4 - (i / wide) * 0.6);
      if (share > 0) dots.rect(x + pole + i, top, 1, high * easeOut(share), color);
    }
  }

  /** Where the hook is, from the building's left side, and what the crane does with it. */
  private crane(b: Building, time: number, near: number, hung: number, lift: number): CranePose {
    const u = b.scale;
    const pose = craneIn(b, time);
    const { at: mast } = mastOf(b);
    const { flight } = this;
    pose.zoom = this.view.zoom;
    pose.foot = Math.round(lerp(pose.foot, 0, clamp(near * 4)));
    pose.reach += 3 * u * near;
    if (flight) {
      const middle = b.width / 2;
      const rope = pose.top - topOf(b) - lift - 1.4 * u;
      if (flight.time < BEATS.lands) {
        const t = easeBoth(clamp(flight.time / BEATS.hooked));
        pose.hook = lerp(flight.from.hook * u, middle, t);
        pose.rope = Math.max(u, lerp(flight.from.rope * u, rope, t));
      } else {
        const t = easeBoth(clamp((flight.time - BEATS.lands - 60) / 420));
        pose.hook = lerp(middle, pose.hook, t);
        pose.rope = lerp(Math.max(u, rope), pose.rope, t);
      }
      return { ...pose, rope: Math.round(pose.rope) };
    }
    const goal = { hook: pose.hook / u, rope: pose.rope / u };
    if (this.trip >= 0) {
      const { over, grab, lift: up, swing } = TRIPS;
      const t = this.trip;
      const pile = this.pileAt(b) / u;
      const target = b.width / 2 / u + (this.landed % 2 ? 1 : -1) * 0.14 * (b.width / u);
      const high = 2.6;
      const wall = (pose.top - standsAt(this.landed) * topOf(b)) / u - 3.4;
      const low = pose.top / u - 4.6;
      goal.hook = t < up ? pile : target;
      goal.rope =
        t < over ? high : t < grab ? low : t < swing ? high : lerp(high, wall, easeIn((t - swing) / 0.2));
    }
    const rests = this.trip < 0;
    const delta = Math.min(100, this.clock - this.armAt);
    this.armAt = this.clock;
    const follow = this.arm && !this.calm ? 1 - Math.exp(-delta / (rests ? 260 : 62)) : 1;
    const was = this.arm ?? goal;
    this.arm = { hook: lerp(was.hook, goal.hook, follow), rope: lerp(was.rope, goal.rope, follow) };
    return {
      ...pose,
      hook: Math.round(this.arm.hook * u),
      rope: Math.max(1, Math.round(this.arm.rope * u)),
      // The arm is as long as it has to be.
      reach: Math.max(pose.reach, Math.abs(this.arm.hook * u - mast) + 2 * u),
    };
  }
  private armAt = 0;
  /** The pile lies where the long arm ends. */
  private pileAt(b: Building): number {
    return mastOf(b).way < 0 ? -5.4 * b.scale : b.width + 5.4 * b.scale;
  }
  /** What the hook carries: a piece of wall, or the whole building. */
  private drawPiece(dots: Dots, x: number, top: number, u: number, share: number) {
    const { inks } = this;
    if (!inks) return;
    const [w, h] = [Math.round(4.4 * u), Math.round(1.9 * u)];
    const left = Math.round(x - w / 2);
    const fill = (fx: number, fy: number, fw: number, fh: number, color: Ink) =>
      share < 1 ? dots.tone(fx, fy, fw, fh, color, share) : dots.rect(fx, fy, fw, fh, color);
    fill(left, top, w, h, inks.town);
    const line = Math.max(1, Math.round(u * 0.24));
    fill(left + line, top + line, w - line * 2, h - line * 2, inks.wood);
    const third = Math.round(w / 3);
    for (const at of [third, third * 2]) fill(left + at, top, line, h, inks.town);
  }

  private drawSling(dots: Dots, b: Building, ground: number, pose: CranePose, lift: number, sway: number) {
    const { inks, flight } = this;
    if (!inks || !flight) return;
    const u = b.scale;
    const share =
      clamp((flight.time - BEATS.hooked * 0.7) / 90) * (1 - clamp((flight.time - BEATS.lands) / 90));
    if (share <= 0) return;
    const hook = { x: b.x + pose.hook, y: ground - Math.round(pose.top) + pose.rope + unitsOf(b, 1) };
    const roof = ground - lift - (b.shape === 'gable' || b.shape === 'barn' ? b.height : topOf(b));
    for (const at of [0.1, 0.9]) dots.line(hook.x, hook.y, b.x + sway + b.width * at, roof, inks.town);
    dots.rect(hook.x - u * 0.6, hook.y - u * 0.3, u * 1.2, Math.max(1, u * 0.6), inks.window);
  }

  private drawTrees(dots: Dots, b: Building, ground: number, near: number, usual: number) {
    const { inks } = this;
    if (!inks || b.beside.length === 0) return;
    // From near it stands a little further away, behind the fence, where it's lighter.
    const side = (x: number) => (x < 0 ? -1 : 1) * 6.4 * b.scale * near;
    const beside = b.beside.map((thing) => ({ ...thing, x: thing.x + side(thing.x) }));
    const town = near > 0 && !inks.plain ? mix(inks.town, inks.far, 0.34 * near) : inks.town;
    drawBeside(dots, { ...b, beside }, ground, { ...inks, town }, usual);
  }

  private drawFence(dots: Dots, b: Building, own: Building, ground: number, share: number) {
    const { inks, parts } = this;
    if (!inks || parts.fence <= 0) return;
    const u = b.scale;
    const step = Math.max(4, 1.55 * u);
    // As long as the site shows it, also when more can be seen.
    const zoom = this.siteView(own).zoom;
    const [wide, high] = [Math.max(2, Math.round(0.85 * u)), Math.round(3.1 * u)];
    const rail = Math.max(1, Math.round(0.4 * u));
    const most = Math.ceil((this.box().width / zoom - own.width) / 2 / (step / zoom)) + 1;
    for (const side of [-1, 1]) {
      const edge = side < 0 ? b.x - 1.2 * u : b.x + b.width + 1.2 * u;
      const reach = easeOut(parts.fence) * most;
      const long = Math.min(reach, most) * step;
      for (const up of [0.8, 2])
        dots.tone(side < 0 ? edge - long : edge, ground - up * u - rail, long, rail, inks.fence, share);
      for (let i = 0; i < reach; i++) {
        const t = easeOut(clamp((reach - i) / 3));
        const h = Math.round(high * t);
        const x = Math.round(edge + side * (i + 0.5) * step - wide / 2);
        dots.tone(x, ground - h, wide, h, inks.fence, share);
        if (wide > 3 && t > 0.9) dots.tone(x + 1, ground - h - 1, wide - 2, 1, inks.fence, share);
      }
    }
  }

  /** The floor it stands on, poured from one side to the other. */
  private drawPlate(dots: Dots, b: Building, ground: number, share: number) {
    const { inks, parts } = this;
    if (!inks) return;
    const u = b.scale;
    const over = 3.2 * u;
    const [left, whole] = [b.x - over, b.width + over * 2];
    const deep = Math.max(2, Math.min(7, Math.round(1.1 * u)));
    // The ground is dug up here from the start.
    dots.tone(left, ground, whole, deep, inks.town, 0.34 * share);
    if (parts.plate <= 0) return;
    const poured = easeBoth(parts.plate) * whole;
    dots.tone(left, ground, poured, deep, inks.concrete, share);
    const rim = mix(inks.concrete, inks.ground, 0.45);
    dots.tone(left, ground + deep - 1, poured, 1, rim, share);
    // Round studs on top, in rows. Under the building nobody sees them.
    const step = whole / Math.max(3, Math.round(whole / (2.1 * u)));
    const [wide, high] = [Math.round(step * 0.55), Math.max(1, Math.round(0.55 * u))];
    for (let x = left + (step - wide) / 2; x + wide < left + poured; x += step) {
      if (this.stands > 0 && x + wide > b.x && x < b.x + b.width) continue;
      dots.tone(x, ground - high, wide, high, inks.concrete, share);
    }
    for (let x = left + step; x < left + poured; x += step) dots.tone(x, ground, 1, deep, rim, share);
  }

  private drawStakes(dots: Dots, b: Building, ground: number, share: number) {
    const { inks, parts } = this;
    if (!inks || parts.stakes <= 0) return;
    const u = b.scale;
    const high = Math.round(4.4 * u * easeOut(parts.stakes));
    const wide = Math.max(1, Math.round(0.45 * u));
    const places = [-2.2 * u, b.width * 0.5, b.width + 2.2 * u].map((x) => Math.round(b.x + x));
    for (const [i, x] of places.entries()) {
      dots.tone(x - wide / 2, ground - high, wide, high, inks.town, share);
      const next = places[i + 1];
      // A strip of cloth at the top of each.
      dots.tone(x + wide / 2, ground - high, 1.6 * u, 1.1 * u, inks.window, share);
      if (next === undefined) continue;
      for (let at = x; at < next; at++) {
        const t = (at - x) / (next - x);
        const y = ground - high + 1.6 * u + Math.sin(Math.PI * t) * 1.1 * u;
        if (Math.floor(at / 2) % 3 < 2) dots.tone(at, y, 1, Math.max(1, u * 0.2), inks.town, share);
      }
    }
  }

  private drawScaffold(dots: Dots, b: Building, ground: number, share: number) {
    const { inks, parts } = this;
    if (!inks || parts.scaffold <= 0) return;
    const u = b.scale;
    const top = topOf(b);
    const high = (Math.min(standsAt(this.stands), 0.9) * top + 2.4 * u) * easeOut(parts.scaffold);
    const pole = Math.max(1, Math.round(0.26 * u));
    const deck = 3.7 * u;
    for (const side of [-1, 1]) {
      const wall = side < 0 ? b.x - 0.5 * u : b.x + b.width + 0.5 * u - pole;
      const out = wall + side * 1.9 * u;
      for (const x of [wall, out]) dots.tone(x, ground - high, pole, high, inks.town, share);
      for (let up = deck; up < high; up += deck) {
        const from = Math.min(wall, out) - 0.4 * u;
        dots.tone(from, ground - up, 1.9 * u + 0.8 * u + pole, Math.max(1, 0.42 * u), inks.wood, share);
      }
      for (let up = 0, i = 0; up + deck < high + deck * 0.5; up += deck, i++) {
        const [a, z] = i % 2 ? [wall, out] : [out, wall];
        if (share >= 1) dots.line(a, ground - up, z, ground - Math.min(high, up + deck), inks.town);
      }
    }
  }

  private drawPile(dots: Dots, b: Building, ground: number, pose: CranePose, share: number) {
    const u = b.scale;
    const carries = this.trip > TRIPS.grab;
    if (this.flight === null || this.stands < ANSWERS) {
      const left = ANSWERS - this.landed - (carries ? 1 : 0);
      const middle = b.x + this.pileAt(b);
      const high = Math.round(1.9 * u);
      // Three at the bottom would be too wide, so they lie on top of each other, not quite straight.
      const off = [0, 0.5, -0.35, 0.3, -0.1];
      for (let i = 0; i < left; i++)
        this.drawPiece(dots, middle + (off[i] ?? 0) * u, ground - high * (i + 1) - i, u, share);
    }
    if (!carries) return;
    const x = b.x + pose.hook;
    const y = ground - Math.round(pose.top) + pose.rope + unitsOf(b, 1) * 2;
    for (const side of [-1, 1]) dots.line(x, y - u, x + side * 1.9 * u, y + u, this.inks?.town ?? 0);
    this.drawPiece(dots, x, y + Math.round(u), u, 1);
  }

  private drawWorker(dots: Dots, b: Building, ground: number, delta: number, near: number, share: number) {
    const { inks, flight, clock } = this;
    if (!inks) return;
    const u = b.scale;
    const high = 4.3 * u;
    if (near < 0.15 || high < 6) return;
    // On the side where the pile isn't.
    const { way } = mastOf(b);
    const works = !flight && this.stands > 0 && this.stands < ANSWERS;
    const free = Math.floor(clock / 6500) % 2 ? 1.6 : 0;
    const from = works || this.trip >= 0 ? 4.6 : 6.4 + free;
    const goal = way < 0 ? b.width + from * u : -from * u;
    const person = this.person ?? { x: goal / u, walks: false, left: way < 0 };
    this.person = person;
    const far = goal / u - person.x;
    const step = (delta / 1000) * 4.6;
    person.walks = !this.calm && !flight && Math.abs(far) > 0.05;
    if (person.walks) person.x += Math.sign(far) * Math.min(Math.abs(far), step);
    else if (!flight) person.x = goal / u;
    // They look at the building, or where they go.
    person.left = person.walks ? far < 0 : way < 0;
    let pose: Pose = 'stands';
    if (person.walks) pose = 'walks';
    else if (flight) pose = Math.floor(clock / 260) % 2 ? 'up' : 'stands';
    else if (this.trip >= 0) pose = 'up';
    else if (works && !this.calm && clock % 5200 < 3100) pose = Math.floor(clock / 270) % 2 ? 'hit' : 'hits';
    const vest = (inks.plain ? null : inks.hue(this.wall.hue ?? 0)) ?? inks.wood;
    drawPerson(
      dots,
      pose,
      { x: b.x + person.x * u, ground, high, share, left: person.left, step: clock / 95 },
      { clothes: inks.town, helmet: inks.window, skin: inks.skin, vest },
    );
  }

  /** Lands on the arm when it's quiet, and leaves when the crane begins to work. */
  private drawBirdOnCrane(dots: Dots, b: Building, ground: number, pose: CranePose, share: number) {
    const { inks } = this;
    if (!inks || this.calm || share < 1) return;
    const { at, way, thick } = mastOf(b);
    const seat = {
      x: b.x + at + (way < 0 ? thick + 4.6 * b.scale : -4.6 * b.scale),
      y: ground - pose.top - 1,
    };
    const since = this.clock - this.disturbed;
    const flies = (t: number) => ({ x: seat.x - way * t * 70, y: seat.y - 6 - easeOut(t) * 46 });
    if (since < 1700) {
      const { x, y } = flies(since / 1700);
      drawBird(dots, x - 3, y, this.clock, inks.town);
    } else if (since > 7000 && !this.flight) {
      const comes = clamp((since - 7000) / 1500);
      if (comes < 1) {
        const { x, y } = flies(1 - easeOut(comes));
        drawBird(dots, x - 3, y, this.clock, inks.town);
        return;
      }
      const looks = Math.floor(this.clock / 900) % 4 === 0;
      for (const [row, line] of ['..##', looks ? '.##.' : '###.', '.###', '..#.'].entries())
        for (const [col, mark] of [...line].entries())
          if (mark === '#') dots.set(seat.x - 2 + (way < 0 ? col : 3 - col), seat.y - 3 + row, inks.town);
    }
  }

  private drawFlyingLetter(dots: Dots, b: Building, ground: number) {
    const { inks, parts } = this;
    if (!inks) return;
    const room = roomOf(b, 1);
    const box = this.box();
    // It comes from where it was written.
    const from = { x: box.x + box.width + 6, y: box.y + (ground - box.y) * 0.5 };
    const to = { x: b.x + room.x + room.width / 2, y: ground - room.up - room.height / 2 };
    const t = parts.letter / ARRIVES;
    const way = easeBoth(t);
    const y = lerp(from.y, to.y, way) - Math.sin(Math.PI * way) * (ground - box.y) * 0.12;
    drawLetter(dots, lerp(from.x, to.x, way), y + Math.sin(t * 16) * 1.4, inks.ink, inks.paper);
  }

  /** A street sign like the ones in the town, with the letters as they're typed. */
  private drawSign(dots: Dots, b: Building, ground: number, near: number, share: number, delta: number) {
    const { inks, parts, plan } = this;
    if (!inks) return;
    const box = this.box();
    const depth = Math.min(box.y + box.height, dots.height) - ground;
    // In a low strip there's no room in front of the building, so it stands next to it.
    const beside = depth < 26;
    const high = beside ? 17 : clamp(Math.round(depth * 0.55), 14, 34);
    const legs = beside ? 4 : clamp(Math.round(depth * 0.12), 2, 7);
    const name = plan.name.trim();
    const size = high - (high > 18 ? 12 : 6);
    const room = Math.round(box.width * (beside ? 0.3 : 0.8)) - 16;
    const key = `${size} ${room} ${name}`;
    if (key !== this.letterKey && name) {
      this.letterKey = key;
      this.changeLetters(setLetters(name, size, room));
    }
    const { lettering } = this;
    if (parts.sign <= 0 || !lettering) {
      this.board = 0;
      if (!name) this.letterKey = '';
      return;
    }
    const goal = Math.max(lettering.width + (high > 18 ? 18 : 12), high * 1.5);
    this.board = this.board === 0 || this.calm ? goal : lerp(this.board, goal, 1 - Math.exp(-delta / 48));
    if (Math.abs(this.board - goal) < 0.6) this.board = goal;
    const wide = Math.round(this.board * near) | 1;
    const h = Math.round(high * near);
    const leg = Math.round(legs * near);
    if (h < 5) return;
    const foot = beside ? ground : ground + Math.round((depth - high - legs) * 0.55 * near) + h + leg;
    const aside = beside ? -mastOf(b).way * (b.width / 2 + 9 * b.scale + this.board / 2) : 0;
    const middle = this.view.at + aside * near;
    const top = foot - h - leg + Math.round((1 - easeOut(parts.sign)) * (h + leg));
    const left = Math.round(middle - wide / 2);
    const fill = (x: number, y: number, w: number, tall: number, color: Ink) => {
      const end = Math.min(foot, y + tall);
      if (end > y) dots.tone(x, y, w, end - y, color, share);
    };
    for (const x of [left + 4, left + wide - 6]) fill(x, top + h, 2, leg, inks.post);
    fill(left + 1, top, wide - 2, h, inks.post);
    fill(left, top + 1, wide, h - 2, inks.post);
    fill(left + 1, top + 1, wide - 2, h - 2, inks.town);
    const start = middle - (lettering.width / 2) * near;
    const base = top + ((high - lettering.size) / 2 - 2) * near;
    for (const [i, { glyph, x }] of lettering.letters.entries()) {
      const t = easeOut((this.since[i] ?? DROPS) / DROPS);
      const drop = (1 - t) * -9;
      const from = Math.round(start + (x - 1) * near);
      const [tall, w] = [Math.ceil(glyph.height * near), Math.ceil(glyph.width * near)];
      for (let row = 0; row < tall; row++) {
        const y = Math.round(base + drop) + row;
        if (y < top + 1 || y >= Math.min(foot, top + h - 1)) continue;
        const line = Math.min(glyph.height - 1, Math.floor((row + 0.5) / near)) * glyph.width;
        for (let col = 0; col < w; col++) {
          if (!glyph.dots[line + Math.min(glyph.width - 1, Math.floor((col + 0.5) / near))]) continue;
          const px = from + col;
          if (px > left && px < left + wide - 1 && threshold(px, y) < share) dots.set(px, y, inks.window);
        }
      }
    }
  }
  /** Letters that were there stay as they are, and only the new ones drop in. */
  private changeLetters(next: Lettering) {
    const was = this.lettering?.letters.map((l) => l.glyph.letter) ?? [];
    const now = next.letters.map((l) => l.glyph.letter);
    let front = 0;
    while (front < was.length && front < now.length && was[front] === now[front]) front++;
    let back = 0;
    while (back < was.length - front && back < now.length - front && was.at(-1 - back) === now.at(-1 - back))
      back++;
    const old = this.since;
    this.since = now.map((_, i) => {
      if (this.calm) return DROPS;
      if (i < front) return old[i] ?? DROPS;
      if (i >= now.length - back) return old[old.length - (now.length - i)] ?? DROPS;
      // Many at once, like a name that was pasted, fall one after the other.
      return -Math.min(i - front, 14) * 26;
    });
    this.lettering = next;
  }

  private drawDust(dots: Dots, b: Building, ground: number, near: number) {
    const { inks } = this;
    if (!inks) return;
    const top = topOf(b);
    for (const { x, up, half, since } of this.dust) {
      const t = since / DUST;
      const grown = Math.max(1, near * 2.6);
      const [cx, y] = [b.x + b.width * x, ground - up * top];
      for (const side of [-1, 1]) {
        for (let i = 0; i < 9; i++) {
          const far = (2 + i * 1.9) * easeOut(t) * grown;
          const high = Math.sin(Math.PI * Math.min(1, t * 1.15)) * (6 - i * 0.55) * grown;
          if (threshold(i * 3, i * 5 + (side > 0 ? 2 : 0)) <= t * 1.1 - 0.15) continue;
          dots.rect(
            cx + side * (half * b.width + far),
            y - 1 - high,
            grown > 1.6 ? 2 : 1,
            grown > 1.6 ? 2 : 1,
            inks.paper,
          );
        }
      }
    }
  }

  /** What isn't covered yet, or not any more, is see-through. */
  finish = (dots: Dots) => {
    const { flight, view } = this;
    if (!flight) return;
    const { width, height, data } = dots;
    const spread = flight.leaving >= 0 ? 1 : spreadAt(flight.time);
    if (spread < 1) {
      const box = this.box();
      const soft = 26;
      const [right, bottom] = [box.x + box.width, box.y + box.height];
      // Sides that lie on the window's edge already have nowhere to go.
      const x1 = right >= width ? width + soft : lerp(right, width + soft, spread);
      const y1 = bottom >= height ? height + soft : lerp(bottom, height + soft, spread);
      const x0 = box.x <= 0 ? -soft : lerp(box.x, -soft, spread);
      const y0 = box.y <= 0 ? -soft : lerp(box.y, -soft, spread);
      for (let y = 0; y < height; y++) {
        const dy = Math.max(y0 - y, y - y1);
        for (let x = 0; x < width; x++) {
          const out = Math.max(dy, x0 - x, x - x1);
          // The edge is torn into dots, but the site itself is never touched.
          if (out < -soft) continue;
          const inside = x >= box.x && x < right && y >= box.y && y < bottom;
          if (!inside && (out >= 0 || threshold(x, y) < 1 + out / soft)) data[y * width + x] = 0;
        }
      }
    }
    if (flight.leaving >= 0) {
      const gone = clamp(flight.leaving / LEAVES) * 1.02;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) if (threshold(x, y) < gone) data[y * width + x] = 0;
      return;
    }
    if (flight.time < BEATS.in) return;
    const own = this.field.building(this.plan.id);
    if (!own) return;
    const b = closer(own, view.zoom, view.at - (own.width / 2) * view.zoom);
    const door = doorOf(b);
    const ground = this.field.measure().ground + Math.round(view.down);
    const open = clamp((view.zoom - 2) / 12) * 1.02;
    const left = Math.max(0, b.x + Math.round(door.x));
    const right = Math.min(width, b.x + Math.round(door.x) + Math.round(door.width));
    const top = Math.max(0, ground - Math.round(door.up) - Math.round(door.height));
    const low = Math.min(height, ground - Math.round(door.up));
    for (let y = top; y < low; y++)
      for (let x = left; x < right; x++) if (threshold(x, y) < open) data[y * width + x] = 0;
  };
}
