/** The small pictures in the theme picker: a few skies side by side, drawn on a tiny dot grid. */
import { Dots, type Ink, ink, seeded, threshold } from '../../field/dots';
import type { Theme } from '../../styles/themes';

type Sky = Theme['sky'];
interface Inks {
  bands: Ink[];
  sun: Ink;
  cloud: Ink;
  ground: Ink;
  town: Ink;
  window: Ink;
  star: Ink | null;
}
const inksOf = (sky: Sky): Inks => ({
  bands: sky.bands.map(ink),
  sun: ink(sky.sun),
  cloud: ink(sky.cloud),
  ground: ink(sky.ground),
  town: ink(sky.town),
  window: ink(sky.window),
  star: sky.star ? ink(sky.star) : null,
});

export interface TinySky {
  /** `seconds` moves the clouds and stars. Zero is a still picture. */
  draw(seconds: number): void;
}

/** More than one sky makes a day in one strip, each handing over to the next in a run of dots. */
export function tinySky(
  context: CanvasRenderingContext2D,
  skies: Sky[],
  width: number,
  height: number,
  seed: string,
): TinySky {
  const inks = skies.map(inksOf);
  const part = width / skies.length;
  const at = (x: number, y: number) => {
    const wobble = skies.length > 1 ? (threshold(x, y) - 0.5) * 12 : 0;
    return Math.max(0, Math.min(skies.length - 1, Math.floor((x + wobble) / part)));
  };
  const inkAt = (x: number) => inks[at(x, 3)] as Inks;
  const ground = Math.round(height * 0.86);
  const base = new Dots(width, height, new ImageData(width, height));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const { bands, ground: soil } = inks[at(x, y)] as Inks;
      if (y >= ground) {
        base.set(x, y, soil);
        continue;
      }
      const place = Math.min(0.9999, y / ground) * (bands.length - 1);
      const index = Math.floor(place);
      const share = Math.max(0, (place - index - 0.3) / 0.7);
      base.set(x, y, bands[threshold(x, y) < share ? index + 1 : index] ?? 0);
    }
  }
  const sun = Math.max(4, Math.round(height * 0.11));
  for (const [i, sky] of skies.entries()) {
    const y = ground - 1 - sky.sunHeight * (ground - sun * 1.7);
    base.disc(Math.round(part * (i + 0.2)), y, sun, inks[i]?.sun ?? 0);
  }

  const random = seeded(seed);
  const stars = Array.from({ length: Math.round((width * height) / 90) }, () => ({
    x: Math.floor(random() * width),
    y: Math.floor(random() * ground * 0.75),
    phase: random() * 20,
  })).filter((s) => inkAt(s.x).star !== null);
  const clouds = Array.from({ length: Math.max(2, Math.round(width / 42)) }, (_, i) => ({
    x: (i + random() * 0.7) * 42,
    y: Math.round(ground * (0.16 + random() * 0.4)),
    w: 10 + Math.round(random() * 9),
    speed: 0.5 + random() * 0.6,
  }));
  const houses: Array<{ x: number; w: number; h: number; roof: boolean; lit: number[] }> = [];
  for (let x = 1 + Math.round(random() * 3); x < width; ) {
    const w = 5 + Math.round(random() * 4);
    const h = 4 + Math.round(random() ** 2 * height * 0.2);
    houses.push({ x, w, h, roof: random() > 0.5, lit: [random(), random(), random(), random()] });
    x += w + 3 + Math.round(random() * 5);
  }

  const dots = new Dots(width, height, new ImageData(width, height));
  return {
    draw(seconds) {
      dots.data.set(base.data);
      for (const star of stars) {
        if (Math.sin(seconds * 1.1 + star.phase) > -0.6) dots.set(star.x, star.y, inkAt(star.x).star ?? 0);
      }
      for (const cloud of clouds) {
        const x = Math.round(((cloud.x + seconds * cloud.speed) % (width + cloud.w * 2)) - cloud.w);
        const color = inkAt(x + cloud.w / 2).cloud;
        dots.rect(x, cloud.y, cloud.w, 2, color);
        dots.rect(x + 2, cloud.y - 2, cloud.w * 0.5, 2, color);
        dots.rect(x + Math.round(cloud.w * 0.45), cloud.y - 1, cloud.w * 0.35, 1, color);
      }
      let last: number | null = null;
      for (const house of houses) {
        const { town, window: light } = inkAt(house.x + house.w / 2);
        const top = ground - house.h;
        dots.rect(house.x, top, house.w, house.h, town);
        if (house.roof) {
          dots.rect(house.x + 1, top - 1, house.w - 2, 1, town);
          dots.rect(house.x + 2, top - 2, house.w - 4, 1, town);
        }
        for (const [i, chance] of house.lit.entries()) {
          const wy = top + 2 + (i >> 1) * 3;
          if (chance < 0.5 && wy < ground - 1) dots.rect(house.x + 1 + (i & 1) * 3, wy, 1, 1, light);
        }
        // Wires tie the town together, here too.
        if (last !== null) {
          const span = house.x - last;
          for (let i = 0; i < span; i++) {
            dots.set(last + i, ground - 4 + Math.round(Math.sin((Math.PI * i) / span) * 1.4), town);
          }
        }
        last = house.x + house.w;
      }
      context.putImageData(dots.image, 0, 0);
    },
  };
}
