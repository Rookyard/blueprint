/**
 * The sky, the town and everything that moves in them.
 *
 * It draws one small picture where each dot is a flat ink, and the browser shows it big with hard
 * edges. That keeps it cheap (a 1440x900 window is about 145,000 dots) and gives the printed look.
 * A dot is always a whole number of screen pixels, so it stays crisp at every Windows scaling.
 *
 * Ambient motion runs at 12 frames a second on purpose, from a timer, so an idle window costs almost
 * nothing. Transitions run at full speed. Everything runs on one clock that stops with the window.
 */
import { BAYER, Dots, type Ink, ink, mix, type Shape, type Stamp, seeded, threshold } from './dots';
import {
  type Cloud,
  drawBird,
  makeClouds,
  makeHaze,
  moonPhase,
  moonStamp,
  type Sky,
  type SkyInks,
  skyInks,
  sunStamp,
} from './sky';
import { type Building, chimneyOf, closer, drawBuilding, planTown, type TownProject, topOf } from './town';

export interface FieldOptions {
  /** CSS pixels per dot. Very large windows get slightly bigger dots. */
  dot?: number;
  /** Share of the height where the ground starts. */
  horizon?: number;
  town?: boolean;
  calm?: boolean;
  /** The element the picture fills. Without it, the canvas is stretched by its own styles. */
  frame?: HTMLElement;
  /** Dots that a layer empties let through what's behind the canvas. */
  seeThrough?: boolean;
}

/**
 * How one picture turns into the next, dot by dot:
 * `print` in small blocks all over, `rise` from the ground up, `spread` as a ring from a point,
 * `fade` everywhere at once.
 */
export type Wipe = 'print' | 'rise' | 'spread' | 'fade' | 'none';
export interface SkyChange {
  wipe?: Wipe;
  ms?: number;
  /** Where a `spread` starts, as shares of the width and height. Without it, at the new sun. */
  origin?: { x: number; y: number };
}

/** What a guest painter gets, once per frame, after the picture and before it's shown. */
export interface LayerFrame {
  dots: Dots;
  /** Milliseconds on the field's own clock, which stops while the window is hidden. */
  time: number;
  delta: number;
  /** The row where the ground starts. */
  ground: number;
  /** CSS pixels per dot. */
  size: number;
  inks: SkyInks;
  /** Has the new picture reached this dot yet? */
  printed: (x: number, y: number) => boolean;
}

export interface Layer {
  /** Before the picture is drawn: move things. Gets the milliseconds since the last frame. */
  move?: (delta: number) => void;
  draw: (frame: LayerFrame) => void;
  /**
   * After everything is drawn, right before it's shown: the last word on every dot. `still` is the part
   * of the picture that never moves: sky, hills and ground.
   */
  finish?: (dots: Dots, still: Uint32Array) => void;
  /** Nothing moves but what the picture has anyway, so it can go on at its slow pace. */
  resting?: () => boolean;
}

/** Where someone looks at the town from. The sky is too far away to notice. */
export interface Camera {
  /** How many times nearer than usual, 1 and up. */
  zoom: number;
  /** A place in the town as it usually is, in dots from the left, and where in the picture it's seen now. */
  x: number;
  at: number;
  /** How many dots lower the ground is. */
  down: number;
  /** The project whose building someone else draws. */
  without: string | null;
}

/** Someone else says how far each part of the town is, by its place from left to right, in dots. */
export interface Direction {
  /** 0 is under the ground, 1 is all there. */
  house: (x: number) => number;
  pole: (x: number) => number;
  /** The wire hangs from the left edge up to here. */
  wire: number;
  /** Which share of the usual lights is on. */
  lit: (x: number) => number;
}

/** A part of the picture, in CSS pixels. */
export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Growth {
  state: 'up' | 'hidden' | 'growing';
  at: number;
  ms: number;
  from: number;
  first?: string;
}
interface Ripple {
  x: number;
  y: number;
  at: number;
}
interface Bird {
  x: number;
  y: number;
}

const FRAME = 1000 / 12;
/** After a stall the story goes on where it was instead of jumping ahead. */
const LONGEST_STEP = 100;
/** What a stall took is made up for bit by bit, by going this much faster, so nothing takes longer. */
const HURRY = 0.5;
/** More than this was a computer that slept, not one that was busy. */
const MOST_BEHIND = 900;
const MOST_DOTS = 430_000;
const RIPPLE = 950;
const SUN_DRESSES = 500;
/** How long a cloud or the sun takes to make room for words, or to come back. */
const MAKES_ROOM = 420;
const POLE = 22;
/** Poles closer than this would be a fence. */
const MIN_SPAN = 34;
const SPARK = 420;
/** How far the sun and the moon are from the left, as a share of the width. */
const SUN_AT = 0.76;
const brightness = (color: Ink) => (color & 0xff) * 3 + ((color >>> 8) & 0xff) * 6 + ((color >>> 16) & 0xff);
const clamp = (n: number, low = 0, high = 1) => Math.max(low, Math.min(high, n));
const settle = (t: number) => 1 - (1 - clamp(t)) ** 3;
/** How high a wire between two poles hangs, a part of the way from one to the other. */
function hangs(
  a: { x: number; y: number },
  b: { x: number; y: number },
  t: number,
  ground: number,
  zoom = 1,
) {
  const sag = Math.min(8 * zoom, (b.x - a.x) / 9);
  return Math.min(ground - 1, a.y + 2 * zoom + (b.y - a.y) * t + Math.sin(Math.PI * t) * sag);
}

export class Field {
  private context: CanvasRenderingContext2D;
  private dots = new Dots(2, 2);
  private size = 3;
  private sky: Sky | null = null;
  private inks: SkyInks | null = null;

  /** The part that never moves: sky, hills and ground. */
  private base: Uint32Array<ArrayBuffer> = new Uint32Array(0);
  private still: Dots | null = null;
  /** The same without hills and ground. */
  private open: Uint32Array<ArrayBuffer> = new Uint32Array(0);
  private camera: Camera | null = null;
  private sunAt = SUN_AT;
  /** Marks the dots that are hills or ground, so the sun can set behind them. */
  private land = new Uint8Array(0);
  private stars: Array<{ x: number; y: number; phase: number; big: boolean }> = [];
  private clouds: Cloud[] = [];
  private haze: Array<{ x: number; y: number; stamp: Stamp }> = [];
  /** Where words stand, in dots. */
  private words: Area[] = [];
  /** How much of each cloud is there, and of the sun or moon. */
  private here = new Map<Cloud | 'sun', number>();
  private disc: Stamp | null = null;
  private sunShape: Shape | null = null;
  private sunHomeAt = Number.NEGATIVE_INFINITY;
  private ripples: Ripple[] = [];
  private flock: { at: number; from: number; y: number; birds: Bird[] } | null = null;
  private nextFlock = 9_000;
  private falling: { at: number; x: number; y: number } | null = null;
  private nextFall = 7_000;
  private luck = seeded('luck');

  private projects: TownProject[] = [];
  private buildings: Building[] = [];
  private hovered: string | null = null;
  private town: Growth = { state: 'up', at: 0, ms: 0, from: 0 };
  private direction: Direction | null = null;
  /** The wire from pole to pole, as it was drawn last. */
  private hung: Array<{ x: number; y: number }> = [];

  private before: Uint32Array<ArrayBuffer> | null = null;
  private blank: Ink | null = null;
  /** For each dot, when the new picture reaches it, from 0 to 255. */
  private moments = new Uint8Array(0);
  private progress = 1;
  private change = { at: 0, ms: 0 };
  private ring: { x: number; y: number; reach: number; soft: number } | null = null;

  private layer: Layer | null = null;

  private running = false;
  private held = false;
  private drawn = false;
  private drawing = false;
  private time = 0;
  private delta = 0;
  private lastNow = 0;
  /** Milliseconds a transition is behind, because this computer couldn't keep up. */
  private behind = 0;
  private frame = 0;
  private timer = 0;
  private observers: ResizeObserver[];
  private wanted: number;
  private horizon: number;
  private withTown: boolean;
  private calm: boolean;
  private box: HTMLElement;

  constructor(
    private canvas: HTMLCanvasElement,
    options: FieldOptions = {},
  ) {
    const context = canvas.getContext('2d', { alpha: options.seeThrough ?? false });
    if (!context) throw new Error('This window has no canvas.');
    this.context = context;
    this.wanted = options.dot ?? 3;
    this.horizon = options.horizon ?? 0.86;
    this.withTown = options.town ?? true;
    this.calm = options.calm ?? false;
    this.box = options.frame ?? canvas;
    canvas.style.imageRendering = 'pixelated';
    // Two watchers: Windows scaling changes the screen pixels, the interface scale the CSS pixels.
    this.observers = (['content-box', 'device-pixel-content-box'] as const).map((box) => {
      const observer = new ResizeObserver((entries) => this.resize(entries[0]));
      observer.observe(this.box, { box });
      return observer;
    });
    document.addEventListener('visibilitychange', this.wake);
    this.resize();
  }

  destroy() {
    this.stop();
    this.layer = null;
    for (const observer of this.observers) observer.disconnect();
    document.removeEventListener('visibilitychange', this.wake);
  }
  start() {
    if (this.running) return;
    this.running = true;
    this.wake();
  }
  stop() {
    this.running = false;
    this.sleep();
  }
  setCalm(calm: boolean) {
    this.calm = calm;
    if (calm) {
      this.ripples = [];
      this.flock = null;
      this.falling = null;
      if (this.town.state === 'growing') this.town.state = 'up';
    }
    this.wake();
  }

  /** Changes the sky. With a wipe, the new one is printed over the old one dot by dot. */
  setSky(sky: Sky, change: SkyChange = {}) {
    const wipe = change.wipe ?? 'none';
    const visible = this.blank !== null || (this.sky !== null && this.drawn);
    const same = this.sky === sky;
    this.sky = sky;
    if (visible && wipe !== 'none') this.beginWipe(this.calm ? { ...change, wipe: 'fade', ms: 260 } : change);
    this.blank = null;
    if (!same) {
      this.inks = skyInks(sky);
      this.paint();
    }
    this.wake();
  }
  /** Shows one flat ink and nothing else, right away, until the next `setSky`. */
  setBlank(color: string | Ink) {
    this.blank = typeof color === 'string' ? ink(color) : color;
    this.before = null;
    this.progress = 0;
    // On an empty page nothing was missed. The opening waits here while the app is still busy.
    this.behind = 0;
    this.draw(0);
    this.wake();
  }

  setProjects(projects: TownProject[]) {
    const old = this.shape();
    this.projects = projects;
    this.plan();
    // Buildings that came, went or grew are printed in, so the town never jumps.
    if (
      old !== this.shape() &&
      this.drawn &&
      this.running &&
      this.town.state === 'up' &&
      !this.before &&
      this.blank === null
    )
      this.beginWipe({ wipe: 'fade', ms: this.calm ? 260 : 420 });
    this.wake();
  }
  /**
   * Lets the town grow out of the ground. `from` is where it starts, 0 at the left to 1 at the right.
   * `first` is the project whose lights come on before all others.
   */
  growTown(ms = 1200, { from = 0, first }: { from?: number; first?: string } = {}) {
    this.town = { state: this.calm ? 'up' : 'growing', at: this.time, ms, from, first };
    this.wake();
  }
  hideTown() {
    this.town = { state: 'hidden', at: this.time, ms: 0, from: 0 };
    this.wake();
  }
  /** Someone else decides how far the town is, until they hand back null. */
  direct(direction: Direction | null) {
    this.direction = direction;
    if (direction) this.town = { state: 'up', at: this.time, ms: 0, from: 0 };
    this.wake();
  }
  /** Someone looks at the town from another place, until they hand back null. */
  look(camera: Camera | null) {
    this.camera = camera;
    this.layLand();
    this.wake();
  }
  /** The building of a project, as it stands in the town. */
  building(id: string): Building | null {
    return this.buildings.find((b) => b.project?.id === id) ?? null;
  }
  /** The share of windows with a light in them, under this sky. */
  usualLights(): number {
    return this.sky && (this.sky.star !== null || this.sky.sunHeight < 0.3) ? 0.42 : 0.14;
  }
  /** The sun or moon stands somewhere else, as a share of the width. Null puts it back. */
  placeSun(at: number | null) {
    this.sunAt = at ?? SUN_AT;
    this.wake();
  }
  /** The buildings of the projects, left to right, in dots. */
  houses(): Array<{ x: number; width: number; height: number }> {
    return this.buildings.flatMap((b) =>
      b.project ? [{ x: b.x, width: b.width, height: Math.max(b.height, topOf(b)) }] : [],
    );
  }
  /** The tops of the poles, left to right, in dots, once the town was drawn. */
  poles(): Array<{ x: number; y: number }> {
    return this.hung.slice(1, -1);
  }
  /** How high the wire hangs at a place, in dots. */
  wireAt(x: number): number {
    const i = this.hung.findIndex((pole) => pole.x > x);
    const [a, b] = [this.hung[i - 1], this.hung[i]];
    return a && b ? hangs(a, b, (x - a.x) / (b.x - a.x), this.groundAt()) : this.groundAt() - POLE;
  }
  /** Draws fewer and bigger dots from now on, for a computer that can't keep up. */
  coarser(by = 1.35) {
    this.wanted = this.size * by;
    this.resize();
  }
  /** The project whose building is under a point in the canvas, in CSS pixels. */
  projectAt(x: number, y: number): { project: TownProject; box: DOMRect } | null {
    if (this.town.state === 'hidden') return null;
    const ground = this.groundAt();
    const px = x / this.size;
    const py = y / this.size;
    const hit = this.buildings.find(
      (b) =>
        b.project &&
        px >= b.x - 2 &&
        px <= b.x + b.width + 2 &&
        py >= ground - b.height - 8 &&
        py <= ground + 3,
    );
    return hit?.project ? { project: hit.project, box: this.boxOf(hit) } : null;
  }
  /** Every project in the picture with the place of its building, in CSS pixels, left to right. */
  places(): Array<{ project: TownProject; box: DOMRect }> {
    return this.buildings.flatMap((b) => (b.project ? [{ project: b.project, box: this.boxOf(b) }] : []));
  }
  hover(id: string | null) {
    if (this.hovered === id) return;
    this.hovered = id;
    this.wake();
  }
  /** Sends a small ring of dots outwards from a point in the canvas, in CSS pixels. */
  ripple(x: number, y: number) {
    if (this.calm || !this.sky) return;
    const spot = { x: Math.round(x / this.size), y: Math.round(y / this.size), at: this.time };
    if (spot.y >= this.groundAt()) return;
    // One click can arrive twice: as a press from the backdrop and as a click from a room.
    const near = (r: Ripple) => Math.hypot(r.x - spot.x, r.y - spot.y) < 3 && spot.at - r.at < 500;
    if (this.ripples.some(near)) return;
    this.ripples = [...this.ripples.slice(-3), spot];
    this.wake();
  }

  /**
   * Words stand here, in CSS pixels. No star shows between their letters, a cloud that would drift
   * behind them dissolves, and so does a sun that's covered.
   */
  keepClear(areas: Area[]) {
    this.words = areas.map(({ x, y, width, height }) => ({
      x: x / this.size,
      y: y / this.size,
      width: width / this.size,
      height: height / this.size,
    }));
    this.wake();
  }

  /** Lets someone else draw on top of the picture, at full speed, until they hand back null. */
  setLayer(layer: Layer | null) {
    this.layer = layer;
    this.wake();
  }
  /**
   * Someone else moves the sun or moon for a while. It stays behind the hills and only shows where the
   * sky is printed. Null puts it back in its place, where it gets its shadow or its phase.
   */
  borrowSun(shape: Shape | null) {
    if (!shape && this.sunShape) this.sunHomeAt = this.time;
    this.sunShape = shape;
    this.wake();
  }
  /** Where the sun or moon is, in dots, or where it would be at another height. */
  sunSpot(at = this.sky?.sunHeight ?? 0.5): { x: number; y: number; r: number } {
    const { width, height } = this.dots;
    const ground = this.groundAt();
    const r = Math.max(8, Math.round(Math.min(width, height) * 0.085));
    return {
      x: Math.round(width * this.sunAt),
      y: Math.round(ground - r * 0.2 - at * (ground - r * 1.6)),
      r,
    };
  }
  /** While a sky spreads from a point: the circle inside which most of it is printed, in dots. */
  printedCircle(): { x: number; y: number; r: number } | null {
    if (!this.before || !this.ring) return null;
    const { x, y, reach, soft } = this.ring;
    return { x, y, r: Math.max(0, ((this.progress - soft * 0.6) / (1 - soft)) * reach) };
  }
  /** A point in the window (as events give it) as a point in the picture, in CSS pixels. */
  pointFrom(clientX: number, clientY: number): { x: number; y: number } {
    const box = this.box.getBoundingClientRect();
    // With the interface scale turned up, window pixels and CSS pixels differ.
    const scale = box.width > 0 ? this.box.clientWidth / box.width : 1;
    return { x: (clientX - box.x) * scale, y: (clientY - box.y) * scale };
  }
  /** The picture's size, in dots, and how many CSS pixels a dot takes. */
  measure() {
    return { width: this.dots.width, height: this.dots.height, ground: this.groundAt(), size: this.size };
  }
  /** Stops the clock, so `step` can move it by hand. For tests and pictures. */
  hold() {
    this.held = true;
    this.sleep();
  }
  step(ms: number) {
    for (let left = ms; left > 0; left -= 16) this.draw(Math.min(16, left));
  }

  private boxOf(b: Building) {
    const top = (this.groundAt() - b.height - 8) * this.size;
    return new DOMRect(b.x * this.size, top, b.width * this.size, (b.height + 8) * this.size);
  }
  private shape() {
    return this.buildings.map((b) => `${b.project?.id ?? ''}:${b.x}:${b.width}:${b.height}`).join();
  }
  private groundAt() {
    return Math.round(this.dots.height * this.horizon);
  }
  /** The same for someone who looks from another place. */
  private groundNow() {
    return this.groundAt() + Math.round(this.camera?.down ?? 0);
  }

  // Time

  /** Something changes on every frame. Otherwise a slow timer is enough. */
  private lively() {
    return (
      (this.layer !== null && !this.layer.resting?.()) ||
      this.before !== null ||
      this.town.state === 'growing' ||
      this.ripples.length > 0 ||
      this.time - this.sunHomeAt < SUN_DRESSES
    );
  }
  private sleep() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    this.frame = 0;
    this.timer = 0;
  }
  private wake = () => {
    // While a frame is being drawn, the tick decides what comes next.
    if (!this.running || this.held || this.drawing) return;
    if (document.hidden) {
      this.sleep();
      return;
    }
    if (this.frame) return;
    this.sleep();
    this.lastNow = 0;
    this.frame = requestAnimationFrame(this.tick);
  };
  private tick = (now: number) => {
    this.frame = 0;
    this.timer = 0;
    if (!this.running || this.held || document.hidden) return;
    this.draw(this.lastNow ? this.stepFor(Math.max(0, now - this.lastNow)) : 16);
    this.lastNow = now;
    if (!this.running || this.held) return;
    if (this.lively()) this.frame = requestAnimationFrame(this.tick);
    else if (!this.calm) this.timer = window.setTimeout(() => this.tick(performance.now()), FRAME);
  };

  /** How far the story goes in this frame. A slow computer shows fewer pictures of it, not a longer one. */
  private stepFor(passed: number) {
    const step = Math.min(LONGEST_STEP, passed);
    if (!this.lively()) {
      this.behind = 0;
      return step;
    }
    this.behind = Math.min(MOST_BEHIND, this.behind + passed - step);
    const more = Math.min(this.behind, passed * HURRY, LONGEST_STEP);
    this.behind -= more;
    return step + more;
  }

  // Building the picture

  private resize(entry?: ResizeObserverEntry) {
    const css = this.box.getBoundingClientRect();
    const content = entry?.contentBoxSize?.[0];
    const real = entry?.devicePixelContentBoxSize?.[0];
    const cssWidth = content?.inlineSize ?? css.width;
    const cssHeight = content?.blockSize ?? css.height;
    if (cssWidth < 1 || cssHeight < 1) return;
    /** Screen pixels per CSS pixel. */
    const scale = real ? real.inlineSize / cssWidth : window.devicePixelRatio || 1;
    const dot = Math.max(this.wanted, Math.sqrt((cssWidth * cssHeight) / MOST_DOTS));
    const size = Math.max(1, Math.round(dot * scale)) / scale;
    const width = Math.max(2, Math.ceil(cssWidth / size - 0.01));
    const height = Math.max(2, Math.ceil(cssHeight / size - 0.01));
    if (width === this.dots.width && height === this.dots.height && size === this.size) return;
    this.size = size;
    if (this.box !== this.canvas) {
      this.canvas.style.width = `${width * size}px`;
      this.canvas.style.height = `${height * size}px`;
    }
    this.canvas.width = width;
    this.canvas.height = height;
    this.dots = new Dots(width, height);
    this.before = null;
    this.drawn = false;
    if (this.blank === null) this.progress = 1;
    this.plan();
    this.paint();
    this.draw(0);
    this.wake();
  }
  private plan() {
    this.buildings = this.withTown
      ? planTown(this.projects, this.dots.width, clamp(this.dots.height / 230, 0.8, 1.6))
      : [];
  }

  private paint() {
    const { sky, inks } = this;
    const { width, height } = this.dots;
    if (!sky || !inks || width <= 2) return;
    const { bands } = inks;
    const ground = this.groundAt();
    const picture = new Dots(width, height);
    const last = bands.length - 1;
    const eight = new Uint32Array(8);
    for (let y = 0; y < height; y++) {
      // Each ink holds for a while, then hands over to the next one in a short run of dots.
      const at = Math.min(0.9999, y / Math.max(1, ground)) * last;
      const index = Math.floor(at);
      const share = clamp((at - index - 0.3) / 0.7);
      const ink1 = bands[index] ?? 0;
      const ink2 = bands[Math.min(last, index + 1)] ?? 0;
      const row = y * width;
      if (share <= 0) {
        picture.data.fill(ink1, row, row + width);
        continue;
      }
      // The pattern comes back every eight dots.
      for (let x = 0; x < 8; x++) eight[x] = threshold(x, y) < share ? ink2 : ink1;
      for (let x = 0; x < width; x++) picture.data[row + x] = eight[x & 7] ?? ink1;
    }
    this.base = picture.data;
    this.still = picture;
    this.open = picture.data.slice();
    this.land = new Uint8Array(width * height);
    this.layLand();

    const random = seeded('sky');
    this.stars = Array.from({ length: Math.round((width * height) / 850) }, () => ({
      x: Math.floor(random() * width),
      y: Math.floor(random() ** 1.6 * ground * 0.88),
      phase: random() * 40,
      big: random() > 0.88,
    }));
    const { r } = this.sunSpot();
    const moon = sky.star !== null;
    this.disc = moon ? moonStamp(r, inks, moonPhase(new Date())) : sunStamp(r, inks);
    this.haze = !moon && sky.sunHeight < 0.35 ? makeHaze(r, inks) : [];
    this.clouds = makeClouds(width, ground, inks, sky.sunHeight >= 0.35);
    // New clouds are there or not from the start.
    const sun = this.here.get('sun');
    this.here = new Map(sun === undefined ? [] : [['sun', sun]]);
  }
  /** Puts the hills and the ground under the sky, for where someone looks from. */
  private layLand() {
    const { still, inks, open, land, camera } = this;
    if (!still || !inks || !this.withTown) return;
    if (camera || land.includes(1)) still.data.set(open);
    // Hills are far away: they come nearer much slower than the town, and move less to the side.
    const near = camera ? camera.zoom ** 0.3 : 1;
    const seen = camera?.at ?? 0;
    const middle = camera ? seen + (camera.x - seen) * 0.35 : 0;
    const ground = this.groundNow();
    this.paintLand(still, inks, ground, { near, seen, middle });
    const above = Math.max(0, Math.min(still.height, Math.floor(ground - 40 * near))) * still.width;
    land.fill(0, 0, above);
    for (let i = above; i < open.length; i++)
      land[i] = open[i] !== still.data[i] || i >= ground * still.width ? 1 : 0;
  }
  /** Far hills, near hills, and a bit of life in the field in front. */
  private paintLand(
    picture: Dots,
    inks: SkyInks,
    ground: number,
    from: { near: number; seen: number; middle: number },
  ) {
    const { width, height } = picture;
    const wide = Math.max(1, width / 480);
    const { near: k, seen, middle } = from;
    for (let x = 0; x < width; x++) {
      const u = (middle + (x - seen) / k) / wide;
      const far = (15 + Math.sin(u / 61 + 4) * 7 + Math.sin(u / 23) * 2.4) * k;
      const near = (7 + Math.sin(u / 47) * 4.2 + Math.sin(u / 19 + 2) * 1.7 + Math.sin(u / 113 + 1) * 7) * k;
      picture.rect(x, ground - far, 1, far, inks.far);
      picture.tone(x, ground - near, 1, near + 1, inks.ground, 0.5);
      picture.rect(x, ground, 1, height - ground, inks.ground);
    }
    if (ground >= height) return;
    // The ground gets darker towards the reader, and tufts keep it from being an empty bar.
    const deep = mix(inks.ground, inks.town, brightness(inks.town) > brightness(inks.ground) ? 0.1 : 0.34);
    const depth = height - ground;
    for (let y = ground + 2; y < height; y++) {
      const share = ((y - ground) / depth - 0.35) * 0.95;
      if (share > 0) picture.tone(0, y, width, 1, deep, share);
    }
    const random = seeded('grass');
    const light = mix(inks.ground, inks.far, 0.42);
    for (let i = 0; i < width / 7; i++) {
      const x = Math.round(seen + (random() * width - middle) * k);
      const y = ground + 5 + Math.round(random() ** 1.5 * depth * 0.6);
      const color = random() > 0.45 ? deep : light;
      picture.set(x, y, color);
      picture.set(x + 1, y - 1, color);
      picture.set(x + 2, y, color);
      if (random() > 0.6) picture.set(x + 3, y - 1, color);
    }
  }

  private beginWipe(change: SkyChange) {
    const { width, height } = this.dots;
    const wipe = change.wipe ?? 'print';
    const before = this.before ?? this.dots.data.slice();
    if (this.before) before.set(this.dots.data);
    // What a layer drew over blank paper keeps moving, so it mustn't stay behind as a ghost.
    if (this.blank !== null && this.layer) before.fill(this.blank);
    this.before = before;
    this.change = { at: this.time, ms: change.ms ?? 900 };
    this.progress = 0;
    if (this.moments.length !== before.length) this.moments = new Uint8Array(before.length);
    const sun = this.sunSpot();
    const ox = change.origin ? change.origin.x * width : sun.x;
    const oy = change.origin ? change.origin.y * height : sun.y;
    const reach = Math.hypot(Math.max(ox, width - ox), Math.max(oy, height - oy));
    // How much of the time dots at the same place are apart from each other.
    const soft = wipe === 'fade' ? 1 : wipe === 'print' ? 0.4 : 0.24;
    this.ring = wipe === 'spread' ? { x: ox, y: oy, reach, soft } : null;
    // This runs right when the sky starts to move, once and over every dot, so it has to be quick.
    const { moments } = this;
    const grain = BAYER.map((level) => level * soft * 254);
    const share = (1 - soft) * 254;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      const down = (y - oy) * (y - oy);
      const line = (y & 7) * 8;
      const block = ((y >> 3) & 7) * 8;
      for (let x = 0; x < width; x++) {
        const place =
          wipe === 'spread'
            ? Math.sqrt((x - ox) * (x - ox) + down) / reach
            : wipe === 'rise'
              ? 1 - y / height
              : (BAYER[block + ((x >> 3) & 7)] ?? 0);
        moments[row + x] = place * share + (grain[line + (x & 7)] ?? 0);
      }
    }
  }

  // Drawing one frame

  private draw(delta: number) {
    if (this.drawing) return;
    this.drawing = true;
    try {
      this.drawFrame(delta);
    } finally {
      this.drawing = false;
    }
  }
  private drawFrame(delta: number) {
    this.time += delta;
    this.delta = delta;
    this.layer?.move?.(delta);
    const { dots, inks } = this;
    if (!inks && this.blank === null) return;
    if (this.blank !== null) dots.data.fill(this.blank);
    else if (inks) this.drawPicture(inks);
    if (this.layer && inks) {
      const { width } = dots;
      this.layer.draw({
        dots,
        time: this.time,
        delta,
        ground: this.groundAt(),
        size: this.size,
        inks,
        printed: (x, y) => {
          if (this.blank !== null) return false;
          if (!this.before) return true;
          const i = Math.round(y) * width + Math.round(x);
          return (this.moments[i] ?? 0) <= this.progress * 255;
        },
      });
    }
    this.layer?.finish?.(dots, this.base);
    this.context.putImageData(dots.image, 0, 0);
    this.drawn = true;
  }
  private drawPicture(inks: SkyInks) {
    const { dots } = this;
    if (this.base.length !== dots.data.length) return;
    dots.data.set(this.base);
    const time = this.calm ? 0 : this.time;
    this.drawSky(inks, time);
    if (this.withTown && this.town.state !== 'hidden') this.drawTown(inks, time);
    if (!this.before) return;
    this.progress = (this.time - this.change.at) / Math.max(1, this.change.ms);
    if (this.progress >= 1) {
      this.before = null;
      this.progress = 1;
      return;
    }
    const limit = this.progress * 255;
    const { before, moments } = this;
    const { data } = dots;
    for (let i = 0; i < data.length; i++) if ((moments[i] ?? 0) > limit) data[i] = before[i] ?? 0;
  }

  private drawSky(inks: SkyInks, time: number) {
    const { dots, sky } = this;
    if (!sky) return;
    const ground = this.groundAt();
    if (sky.star) {
      for (const star of this.stars) {
        const glint = Math.sin(time / 900 + star.phase);
        if (glint < -0.55 || this.behindWords(star.x - 2, star.y - 2, 5, 5)) continue;
        dots.set(star.x, star.y, inks.star);
        if (star.big && glint > 0.5) {
          dots.set(star.x - 1, star.y, inks.star);
          dots.set(star.x + 1, star.y, inks.star);
          dots.set(star.x, star.y - 1, inks.star);
          dots.set(star.x, star.y + 1, inks.star);
        }
      }
      if (!this.calm) this.drawFallingStar(inks, time, ground);
    }
    this.drawSun(inks);
    for (const cloud of this.clouds) {
      const span = dots.width + cloud.stamp.width * 2;
      const x = ((cloud.x * span + (time / 1000) * cloud.speed) % span) - cloud.stamp.width;
      const { width, height } = cloud.stamp;
      const share = this.shareOf(cloud, this.behindWords(x, cloud.y * ground, width, height));
      if (share > 0) cloud.stamp.draw(dots, x, cloud.y * ground, this.land, share);
    }
    if (!sky.star && !this.calm) this.drawFlock(inks, time, ground);
    for (const ripple of this.ripples) this.drawRipple(ripple, inks, ground);
    if (this.ripples.length) this.ripples = this.ripples.filter((r) => this.time - r.at < RIPPLE);
  }
  private behindWords(x: number, y: number, width: number, height: number) {
    return this.words.some(
      (area) =>
        x < area.x + area.width && x + width > area.x && y < area.y + area.height && y + height > area.y,
    );
  }
  /** Dissolves something that's in the way, and brings it back afterwards. */
  private shareOf(what: Cloud | 'sun', away: boolean) {
    const goal = away ? 0 : 1;
    const was = this.here.get(what);
    const step = this.delta / MAKES_ROOM;
    const share =
      was === undefined || this.calm
        ? goal
        : was < goal
          ? Math.min(goal, was + step)
          : Math.max(goal, was - step);
    this.here.set(what, share);
    return share;
  }
  private drawSun(inks: SkyInks) {
    const { dots, land } = this;
    if (this.sunShape) {
      dots.block(this.sunShape, inks.sun, (_x, _y, i) => !land[i]);
      return;
    }
    if (!this.disc) return;
    const { x, y, r } = this.sunSpot();
    const share = this.shareOf('sun', this.behindWords(x, y, 1, 1));
    if (share < 1) {
      if (share > 0) this.disc.draw(dots, x - r, y - r, land, share);
      return;
    }
    const dressed = (this.time - this.sunHomeAt) / SUN_DRESSES;
    if (dressed < 1) {
      dots.block({ x, y, w: r, h: r, round: 1 }, inks.sun, (_x, _y, i) => !land[i]);
      this.disc.draw(dots, x - r, y - r, land, dressed);
      return;
    }
    this.disc.draw(dots, x - r, y - r, land);
    for (const bar of this.haze) bar.stamp.draw(dots, x + bar.x, y + bar.y, land);
  }
  private drawRipple({ x, y, at }: Ripple, inks: SkyInks, ground: number) {
    const { dots, sky } = this;
    const color = sky?.star ? inks.star : inks.cloud;
    for (const [late, far] of [
      [0, 30],
      [150, 17],
    ] as const) {
      const t = (this.time - at - late) / (RIPPLE - late);
      if (t <= 0 || t >= 1) continue;
      // A band of loose dots that gets thinner as it grows, like a print running out of ink.
      const outer = 2 + far * settle(t);
      const inner = Math.max(0, outer - 3.2 + t * 1.4);
      const share = 0.62 * (1 - t) ** 0.8;
      const reach = Math.ceil(outer);
      for (let dy = -reach; dy <= reach; dy++) {
        if (y + dy >= ground) break;
        for (let dx = -reach; dx <= reach; dx++) {
          const d = Math.hypot(dx, dy);
          if (d <= outer && d > inner && threshold(x + dx, y + dy) < share) dots.set(x + dx, y + dy, color);
        }
      }
    }
  }
  /** Now and then one to three birds cross the sky, in no hurry. */
  private drawFlock(inks: SkyInks, time: number, ground: number) {
    const { width } = this.dots;
    if (!this.flock) {
      if (time < this.nextFlock) return;
      const count = 1 + Math.floor(this.luck() * 3);
      // Over the roofs when there are words in the sky, because nobody reads through a flock.
      const height = this.words.length > 0 ? 0.62 + this.luck() * 0.08 : 0.28 + this.luck() * 0.24;
      this.flock = {
        at: time,
        from: this.luck() > 0.5 ? 1 : -1,
        y: ground * height,
        birds: Array.from({ length: count }, (_, i) => ({
          x: i * -11 - this.luck() * 4,
          y: (i % 2 ? -1 : 1) * i * 4 + this.luck() * 3,
        })),
      };
    }
    const { at, from, y, birds } = this.flock;
    const way = ((time - at) / 1000) * 23;
    if (way > width + 60) {
      this.flock = null;
      this.nextFlock = time + 35_000 + this.luck() * 60_000;
      return;
    }
    for (const [i, bird] of birds.entries()) {
      const along = way + bird.x;
      const x = from > 0 ? along - 10 : width - along;
      const drift = Math.sin(time / 1900 + i) * 2.5 - way * 0.05;
      if (x > -10 && x < width + 3) drawBird(this.dots, x, y + bird.y + drift, time + i * 260, inks.town);
    }
  }
  private drawFallingStar(inks: SkyInks, time: number, ground: number) {
    const { dots } = this;
    if (!this.falling) {
      if (time < this.nextFall) return;
      this.falling = {
        at: time,
        x: dots.width * (0.12 + this.luck() * 0.55),
        y: ground * (0.06 + this.luck() * 0.22),
      };
    }
    const t = (time - this.falling.at) / 750;
    if (t >= 1) {
      this.falling = null;
      this.nextFall = time + 22_000 + this.luck() * 45_000;
      return;
    }
    const head = t * 62;
    const tail = Math.max(0, head - 26 * Math.sin(Math.PI * Math.min(1, t * 1.2)));
    for (let i = tail; i <= head; i += 0.5) {
      const x = Math.round(this.falling.x + i);
      const y = Math.round(this.falling.y + i * 0.42);
      if (threshold(x, y) < 0.25 + ((i - tail) / Math.max(1, head - tail)) * 0.9) dots.set(x, y, inks.star);
    }
  }

  /** How far a place in the town has come up, from 0 to 1. */
  private grown(x: number, extra = 0) {
    const { state, at, ms, from } = this.town;
    if (state === 'up') return 1;
    const reach = Math.max(from, 1 - from) * this.dots.width;
    const wait = (Math.abs(x - from * this.dots.width) / Math.max(1, reach)) * ms * 0.5 + extra;
    return settle((this.time - at - wait) / Math.max(1, ms * 0.5));
  }
  private drawTown(inks: SkyInks, time: number) {
    const { dots, sky } = this;
    if (!sky) return;
    const ground = this.groundNow();
    const usual = this.usualLights();
    let lit = usual;
    let first: Building | null = null;
    let litFirst = 0;
    let spark: number | null = null;
    if (this.town.state === 'growing') {
      // A spark runs along the wire to one house, its windows come on, and then the others follow.
      const since = this.time - this.town.at - this.town.ms;
      first = this.firstHouse();
      if (first && since > -SPARK && since < 0) {
        const to = first.x + first.width / 2;
        const start = to < dots.width / 2 ? dots.width : 0;
        spark = start + (to - start) * (1 - (-since / SPARK) ** 1.6);
      }
      litFirst = since < 0 ? 0 : Math.max(usual, 0.55);
      lit = usual * clamp((since - 420) / 900);
      if (since > 1400) {
        this.town.state = 'up';
        litFirst = usual;
      }
    }
    this.drawWires(inks, ground, time, spark);
    const { direction, camera } = this;
    for (const own of this.buildings) {
      const b = camera ? closer(own, camera.zoom, this.seenAt(own.x)) : own;
      if (camera) {
        const room = camera.zoom * 40;
        if (b.x > dots.width + room || b.x + b.width < -room) continue;
        if (b.project && b.project.id === camera.without) continue;
      }
      const middle = b.x + b.width / 2;
      const rise = direction ? direction.house(middle) : this.grown(middle);
      const hovered = this.hovered !== null && b.project?.id === this.hovered;
      const light = direction ? usual * direction.lit(middle) : own === first ? litFirst : lit;
      // Clocks and lamps are always on, unless the whole house has no light yet.
      const dim = direction ? 1 - direction.lit(middle) : 0;
      const dimmed = dim > 0 ? { ...inks, window: mix(inks.window, inks.town, dim * 0.88) } : inks;
      drawBuilding(dots, b, ground, dimmed, time, rise, hovered, light);
      if (rise === 1 && (!direction || light > 0)) this.drawSmoke(b, inks, ground, time);
    }
  }
  /** Where a place in the town is seen, for someone who looks from another place. */
  private seenAt(x: number) {
    const { camera } = this;
    return camera ? camera.at + (x - camera.x) * camera.zoom : x;
  }
  /** The house that lights up first: the one asked for, or a tall one near the middle. */
  private firstHouse(): Building | null {
    const { first } = this.town;
    const own = this.buildings.find((b) => b.project && b.project.id === first && b.windows.length > 0);
    if (own) return own;
    const middle = this.dots.width / 2;
    const score = (b: Building) => b.height * 1.5 - Math.abs(b.x + b.width / 2 - middle) * 0.6;
    const houses = this.buildings.filter((b) => b.windows.length > 1);
    return houses.reduce<Building | null>((best, b) => (!best || score(b) > score(best) ? b : best), null);
  }
  /** The smoke of a building that someone else draws. `share` is how much of it is there yet. */
  smoke(b: Building, ground: number, share: number) {
    if (this.inks && share > 0) this.drawSmoke(b, this.inks, ground, this.time, share);
  }
  private drawSmoke(b: Building, inks: SkyInks, ground: number, time: number, share = 1) {
    const chimney = chimneyOf(b);
    const k = this.camera?.zoom ?? 1;
    if (this.calm || !chimney || k > 9) return;
    const x = b.x + chimney.x + Math.floor((chimney.width - 1) / 2);
    const top = ground - chimney.top - 1;
    for (let i = 0; i < 4; i++) {
      const t = (time / 6400 + i / 4 + (b.seed ?? b.x) * 0.013) % 1;
      const r = (1 + t * 2.6) * k;
      const px = x + t ** 1.6 * 13 * k;
      const py = top - 1 - t * 15 * k - r;
      for (let dy = -Math.floor(r); dy <= r; dy++) {
        for (let dx = -Math.floor(r); dx <= r; dx++) {
          const sx = Math.round(px + dx);
          const sy = Math.round(py + dy);
          if (dx * dx + dy * dy <= r * r + 0.4 && threshold(sx, sy) < (1.25 - t * 1.3) * share)
            this.dots.set(sx, sy, inks.cloud);
        }
      }
    }
  }
  /** Poles stand between the buildings and carry one wire through the whole town. */
  private drawWires(inks: SkyInks, ground: number, time: number, spark: number | null) {
    const { dots, direction } = this;
    const k = this.camera?.zoom ?? 1;
    const poles: Array<{ x: number; y: number }> = [];
    let end = -40;
    for (const [i, b] of this.buildings.entries()) {
      const next = this.buildings[i + 1];
      const gap = (next?.x ?? 0) - (b.x + b.width);
      if (!next || gap < 6) continue;
      const x = Math.round(b.x + b.width + gap / 2);
      if (x - end < MIN_SPAN) continue;
      end = x;
      const up = Math.round(POLE * k * (direction ? direction.pole(x) : this.grown(x, 60)));
      const seen = Math.round(this.seenAt(x));
      poles.push({ x: seen, y: ground - up });
      if (up < 1) continue;
      dots.rect(seen, ground - up, Math.max(1, Math.round(k * 0.5)), up, inks.town);
      if (up > 4) dots.rect(seen - 2 * k, ground - up + 2 * k, 5 * k, Math.max(1, k * 0.4), inks.town);
    }
    const first = poles[0];
    const last = poles.at(-1);
    if (!first || !last) return;
    // The wire comes in from the next town and goes on to the one after.
    const line = [
      { x: Math.min(-10, first.x - 60 * k), y: first.y },
      ...poles,
      { x: Math.max(dots.width + 10, last.x + 60 * k), y: last.y },
    ];
    this.hung = line;
    const reach = direction?.wire ?? dots.width;
    for (const [i, a] of line.entries()) {
      const b = line[i + 1];
      if (!b) break;
      const span = b.x - a.x;
      if (b.x < 0 || a.x > dots.width) continue;
      const yAt = (t: number) => hangs(a, b, t, ground, k);
      let was = Math.round(yAt(Math.max(0, -a.x) / span));
      for (let step = Math.max(0, -a.x); step <= span && a.x + step <= reach; step++) {
        const y = Math.round(yAt(step / span));
        // Fill the steps, so a steep wire has no holes.
        dots.rect(a.x + step, Math.min(y, was + 1), 1, Math.max(1, Math.abs(y - was)), inks.town);
        was = y;
      }
      if (spark !== null && spark >= a.x && spark < b.x) {
        const y = yAt((spark - a.x) / span);
        dots.rect(spark - 1, y - 1, 3, 3, inks.window);
      }
      if (this.calm || direction || this.town.state !== 'up') continue;
      // Now and then something travels along the wire.
      const t = ((time / 26 + i * 137) % 620) / span;
      if (t < 1) dots.rect(a.x + span * t - 1, yAt(t) - 1, 2, 2, inks.window);
    }
  }
}
