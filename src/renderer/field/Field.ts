/**
 * The sky, the town and everything that moves in them.
 *
 * It draws one small picture where each dot is a flat ink, and the browser shows it big with hard
 * edges. That keeps it cheap (a 1440x900 window is about 130,000 dots) and gives the printed look.
 * Ambient motion runs at 12 frames a second on purpose. Transitions run at full speed.
 */
import type { Theme } from '../styles/themes';
import { Dots, type Ink, ink, seeded, threshold } from './dots';
import { type Building, drawBuilding, planTown, type TownProject } from './town';

export interface FieldOptions {
  /** CSS pixels per dot. */
  dot?: number;
  /** Share of the height where the ground starts. */
  horizon?: number;
  town?: boolean;
  calm?: boolean;
}
type Sky = Theme['sky'];

/** How one picture turns into the next: each dot has its moment, from 0 to 1. */
export type Wipe = 'print' | 'rise' | 'spread' | 'none';

interface Cloud {
  x: number;
  y: number;
  w: number;
  speed: number;
  puffs: Array<{ x: number; w: number; h: number }>;
}

export class Field {
  private context: CanvasRenderingContext2D;
  private dots = new Dots(2, 2);
  private base: Uint32Array<ArrayBuffer> = new Uint32Array(0);
  private before: Uint32Array<ArrayBuffer> | null = null;
  private sky: Sky | null = null;
  private inks: Record<string, Ink> = {};
  private stars: Array<{ x: number; y: number; phase: number; big: boolean }> = [];
  private clouds: Cloud[] = [];
  private buildings: Building[] = [];
  private projects: TownProject[] = [];
  private frame = 0;
  private lastDraw = 0;
  private changedAt = 0;
  private changeFor = 0;
  private wipe: Wipe = 'none';
  private origin = { x: 0.5, y: 0.5 };
  private riseAt = 0;
  private risen = true;
  private hovered: Building | null = null;
  private running = false;
  private observer: ResizeObserver;
  private dot: number;
  private horizon: number;
  private withTown: boolean;
  private calm: boolean;

  constructor(
    private canvas: HTMLCanvasElement,
    options: FieldOptions = {},
  ) {
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('This window has no canvas.');
    this.context = context;
    this.dot = options.dot ?? 3;
    this.horizon = options.horizon ?? 0.86;
    this.withTown = options.town ?? true;
    this.calm = options.calm ?? false;
    canvas.style.imageRendering = 'pixelated';
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  destroy() {
    this.stop();
    this.observer.disconnect();
  }
  start() {
    if (this.running) return;
    this.running = true;
    this.frame = requestAnimationFrame(this.tick);
  }
  stop() {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }
  setCalm(calm: boolean) {
    this.calm = calm;
    this.lastDraw = 0;
  }

  /** Changes the sky. With a wipe, the new one is printed over the old one dot by dot. */
  setSky(sky: Sky, change: { wipe?: Wipe; ms?: number; origin?: { x: number; y: number } } = {}) {
    if (this.sky && change.wipe && change.wipe !== 'none' && !this.calm) {
      this.before = this.dots.data.slice();
      this.wipe = change.wipe;
      this.origin = change.origin ?? { x: 0.5, y: 0.5 };
      this.changedAt = performance.now();
      this.changeFor = change.ms ?? 900;
    }
    this.sky = sky;
    this.paintBase();
    this.lastDraw = 0;
  }
  setProjects(projects: TownProject[]) {
    this.projects = projects;
    this.plan();
    this.lastDraw = 0;
  }
  /** Lets the town grow out of the ground, left to right. */
  growTown(ms = 1200) {
    if (this.calm) return;
    this.riseAt = performance.now();
    this.risen = false;
    window.setTimeout(() => {
      this.risen = true;
    }, ms + 600);
  }
  hideTown() {
    this.risen = false;
    this.riseAt = Number.POSITIVE_INFINITY;
  }
  /** The project whose building is under a point in the canvas, in CSS pixels. */
  projectAt(x: number, y: number): { project: TownProject; box: DOMRect } | null {
    const ground = this.groundAt();
    const px = x / this.dot;
    const py = y / this.dot;
    for (const b of this.buildings) {
      if (!b.project) continue;
      if (px >= b.x - 2 && px <= b.x + b.width + 2 && py >= ground - b.height - 8 && py <= ground + 3) {
        const top = (ground - b.height - 8) * this.dot;
        return {
          project: b.project,
          box: new DOMRect(b.x * this.dot, top, b.width * this.dot, (b.height + 8) * this.dot),
        };
      }
    }
    return null;
  }
  hover(id: string | null) {
    this.hovered = this.buildings.find((b) => b.project?.id === id && id !== null) ?? null;
    this.lastDraw = 0;
  }

  private groundAt() {
    return Math.round(this.dots.height * this.horizon);
  }
  private resize() {
    const box = this.canvas.getBoundingClientRect();
    const width = Math.max(2, Math.ceil(box.width / this.dot));
    const height = Math.max(2, Math.ceil(box.height / this.dot));
    if (width === this.dots.width && height === this.dots.height) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.dots = new Dots(width, height);
    this.before = null;
    const random = seeded('sky');
    this.stars = Array.from({ length: Math.round((width * height) / 900) }, () => ({
      x: Math.floor(random() * width),
      y: Math.floor(random() ** 1.6 * height * this.horizon * 0.85),
      phase: random() * 40,
      big: random() > 0.86,
    }));
    this.clouds = Array.from({ length: Math.max(3, Math.round(width / 90)) }, (_, i) => {
      const w = 24 + random() * 46;
      const puffs = Array.from({ length: 3 + Math.floor(random() * 3) }, (_p, p) => ({
        x: (p / 5) * w + random() * 6,
        w: w * (0.25 + random() * 0.3),
        h: 3 + random() * 7,
      }));
      return {
        x: random() * width,
        y: height * (0.1 + 0.42 * random()),
        w,
        speed: 0.6 + (i % 3) * 0.5,
        puffs,
      };
    });
    this.plan();
    this.paintBase();
    this.lastDraw = 0;
    if (!this.running) this.draw(performance.now());
  }
  private plan() {
    this.buildings = this.withTown
      ? planTown(this.projects, this.dots.width, Math.max(0.8, Math.min(1.6, this.dots.height / 230)))
      : [];
  }

  /** The part that never moves: sky, sun and ground. */
  private paintBase() {
    const { sky } = this;
    if (!sky) return;
    const { width, height } = this.dots;
    const bands = sky.bands.map(ink);
    this.inks = {
      sun: ink(sky.sun),
      cloud: ink(sky.cloud),
      ground: ink(sky.ground),
      town: ink(sky.town),
      window: ink(sky.window),
      star: ink(sky.star ?? sky.sun),
    };
    const base = new Dots(width, height, new ImageData(width, height));
    const ground = this.groundAt();
    const last = bands.length - 1;
    for (let y = 0; y < height; y++) {
      // Each ink holds for a while, then hands over to the next one in a short run of dots.
      const at = Math.min(0.9999, y / Math.max(1, ground)) * last;
      const index = Math.floor(at);
      const share = Math.max(0, Math.min(1, (at - index - 0.3) / 0.7));
      for (let x = 0; x < width; x++) {
        base.data[y * width + x] = bands[threshold(x, y) < share ? Math.min(last, index + 1) : index] ?? 0;
      }
    }
    const r = Math.round(Math.min(width, height) * 0.085);
    base.disc(width * 0.76, ground - r * 0.2 - sky.sunHeight * (ground - r * 1.6), r, this.inks.sun ?? 0);
    if (this.withTown) {
      const hill = (x: number) =>
        Math.sin(x / 47) * 3.5 + Math.sin(x / 19 + 2) * 1.4 + Math.sin(x / 113 + 1) * 6;
      for (let x = 0; x < width; x++) {
        const far = ground - 7 - hill(x) * 1.2;
        base.tone(x, far, 1, ground - far + 1, this.inks.ground ?? 0, 0.5);
        base.rect(x, ground, 1, height - ground, this.inks.ground ?? 0);
      }
    }
    this.base = base.data;
  }

  private tick = (now: number) => {
    if (!this.running) return;
    this.frame = requestAnimationFrame(this.tick);
    if (document.hidden) return;
    const busy = this.before !== null || !this.risen;
    if (!busy && this.calm && this.lastDraw !== 0) return;
    if (!busy && this.lastDraw !== 0 && now - this.lastDraw < 1000 / 12) return;
    this.draw(now);
  };

  private draw(now: number) {
    if (!this.sky) return;
    this.lastDraw = now;
    const { dots } = this;
    dots.data.set(this.base);
    const time = this.calm ? 0 : now;
    this.drawSkyLife(time);
    if (this.withTown) this.drawTown(now, time);
    if (this.before) this.drawWipe(now);
    this.context.putImageData(dots.image, 0, 0);
  }

  private drawSkyLife(time: number) {
    const { dots, sky, inks } = this;
    if (!sky) return;
    if (sky.star) {
      for (const star of this.stars) {
        const glint = Math.sin(time / 900 + star.phase);
        if (glint < -0.55) continue;
        dots.set(star.x, star.y, inks.star ?? 0);
        if (star.big && glint > 0.5) {
          dots.set(star.x - 1, star.y, inks.star ?? 0);
          dots.set(star.x + 1, star.y, inks.star ?? 0);
          dots.set(star.x, star.y - 1, inks.star ?? 0);
          dots.set(star.x, star.y + 1, inks.star ?? 0);
        }
      }
    }
    for (const cloud of this.clouds) {
      const span = dots.width + cloud.w * 2;
      const x = ((cloud.x + (time / 1000) * cloud.speed) % span) - cloud.w;
      for (const puff of cloud.puffs) {
        dots.rect(x + puff.x, cloud.y - puff.h, puff.w, puff.h, inks.cloud ?? 0);
        dots.rect(x + puff.x + 1, cloud.y - puff.h - 1, puff.w - 2, 1, inks.cloud ?? 0);
      }
      dots.rect(x, cloud.y - 1, cloud.w, 2, inks.cloud ?? 0);
      dots.tone(x + 3, cloud.y + 1, cloud.w - 8, 2, inks.cloud ?? 0, 0.5);
    }
  }

  private drawTown(now: number, time: number) {
    const { dots, sky } = this;
    if (!sky) return;
    const inks = { town: this.inks.town ?? 0, window: this.inks.window ?? 0, ground: this.inks.ground ?? 0 };
    const ground = this.groundAt();
    const dark = sky.star !== null || sky.sunHeight < 0.3;
    let previous: { x: number; y: number } | null = null;
    for (const [index, b] of this.buildings.entries()) {
      const delay = index * 45;
      const t = this.risen ? 1 : Math.max(0, Math.min(1, (now - this.riseAt - delay) / 520));
      const rise = 1 - (1 - t) ** 3;
      drawBuilding(dots, b, ground, inks, time, rise, b === this.hovered, dark ? 0.42 : 0.14);
      // A pole after each building carries the wires that tie the town together.
      const next = this.buildings[index + 1];
      if (!next || rise < 1) continue;
      const gap = next.x - (b.x + b.width);
      if (gap < 7) continue;
      const pole = { x: Math.round(b.x + b.width + gap / 2), y: ground - 22 };
      dots.rect(pole.x, pole.y, 1, 22, inks.town);
      dots.rect(pole.x - 2, pole.y + 2, 5, 1, inks.town);
      if (previous) this.drawWire(previous, pole, inks, time, index);
      previous = pole;
    }
  }
  private drawWire(
    a: { x: number; y: number },
    b: { x: number; y: number },
    inks: { town: Ink; window: Ink },
    time: number,
    index: number,
  ) {
    const span = b.x - a.x;
    const sag = Math.min(9, span / 9);
    const yAt = (t: number) => a.y + 2 + (b.y - a.y) * t + Math.sin(Math.PI * t) * sag;
    for (let i = 0; i <= span; i++) this.dots.set(a.x + i, yAt(i / span), inks.town);
    if (this.calm) return;
    // Now and then something travels along the wire.
    const t = ((time / 26 + index * 137) % 620) / span;
    if (t < 1) this.dots.rect(a.x + span * t - 1, yAt(t) - 1, 2, 2, inks.window);
  }

  private drawWipe(now: number) {
    const { before, dots } = this;
    if (!before) return;
    const t = (now - this.changedAt) / this.changeFor;
    if (t >= 1 || before.length !== dots.data.length) {
      this.before = null;
      return;
    }
    const { width, height } = dots;
    const reach = Math.hypot(
      Math.max(this.origin.x, 1 - this.origin.x) * width,
      Math.max(this.origin.y, 1 - this.origin.y) * height,
    );
    const soft = 0.28;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const place =
          this.wipe === 'spread'
            ? Math.hypot(x - this.origin.x * width, y - this.origin.y * height) / reach
            : this.wipe === 'rise'
              ? 1 - y / height
              : threshold(x >> 3, y >> 3);
        const moment = place * (1 - soft) + threshold(x, y) * soft;
        const i = y * width + x;
        if (moment > t) dots.data[i] = before[i] ?? 0;
      }
    }
  }
}
