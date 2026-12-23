/**
 * The building site of a new project: what stands there after which answers, and when things happen in the
 * move that sets the building down in the town. No drawing here, so it can be tested.
 *
 * Every part has a goal that only depends on the answers, and goes there by itself. So answers can come in
 * any order, be changed and be taken back, and the picture always ends up right.
 */
import type { LanguageId } from '../../../../shared';
import type { Plan } from './index';

export const clamp = (n: number, low = 0, high = 1) => Math.max(low, Math.min(high, n));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeOut = (t: number) => 1 - (1 - clamp(t)) ** 3;
export const easeIn = (t: number) => clamp(t) ** 2;
export const easeBoth = (t: number) => {
  const c = clamp(t);
  return c < 0.5 ? 4 * c ** 3 : 1 - (-2 * c + 2) ** 3 / 2;
};

/** How much of the building stands after so many answers. */
const STANDS = [0, 0.3, 0.5, 0.7, 0.86, 1];
export const ANSWERS = STANDS.length - 1;
export const standsAt = (answers: number): number => {
  const at = clamp(answers, 0, ANSWERS);
  const low = Math.floor(at);
  return lerp(STANDS[low] ?? 0, STANDS[Math.min(ANSWERS, low + 1)] ?? 1, at - low);
};

/** How far each part is, from 0 to 1. */
export interface Parts {
  /** The board with the name. */
  sign: number;
  /** The fence around the lot. */
  fence: number;
  /** Walls on the bare beams. */
  walls: number;
  flag: number;
  /** The floor under it. */
  plate: number;
  /** A letter flies in, and then there's a light in a window with someone who reads it. */
  letter: number;
  /** Sticks and a rope, before anything stands there. */
  stakes: number;
  /** Poles and boards to work on, until it's done. */
  scaffold: number;
}
/** Milliseconds each part takes to come. It leaves faster. */
const TAKES: Record<keyof Parts, number> = {
  sign: 380,
  fence: 900,
  walls: 950,
  flag: 420,
  plate: 900,
  letter: 1000,
  stakes: 320,
  scaffold: 500,
};
/** How far the letter's part is when it arrives at the window. */
export const ARRIVES = 0.72;

export const nothing = (): Parts => ({
  sign: 0,
  fence: 0,
  walls: 0,
  flag: 0,
  plate: 0,
  letter: 0,
  stakes: 1,
  scaffold: 0,
});
export const answersIn = ({ settled }: Plan): number => Object.values(settled).filter(Boolean).length;

export function goalsFor(plan: Plan): Parts {
  const { settled } = plan;
  const answers = answersIn(plan);
  const on = (yes: boolean) => (yes ? 1 : 0);
  return {
    sign: on(plan.name.trim() !== ''),
    fence: on(settled.place),
    walls: on(settled.language),
    flag: on(settled.language && plan.language !== null),
    plate: on(settled.baseplate && plan.baseplate),
    letter: on(settled.message && plan.message.trim() !== ''),
    stakes: on(answers < 2),
    scaffold: on(answers > 0 && answers < ANSWERS),
  };
}
export const approach = (now: number, goal: number, step: number): number =>
  now < goal ? Math.min(goal, now + step) : Math.max(goal, now - step);
/** All parts a little later. */
export function grow(parts: Parts, goals: Parts, delta: number): Parts {
  const next = { ...parts };
  for (const part of Object.keys(TAKES) as Array<keyof Parts>) {
    const leaving = goals[part] < parts[part];
    next[part] = approach(parts[part], goals[part], (delta / TAKES[part]) * (leaving ? 2.2 : 1));
  }
  return next;
}
export const same = (a: Parts, b: Parts): boolean =>
  (Object.keys(TAKES) as Array<keyof Parts>).every((part) => a[part] === b[part]);

/** One trip of the crane, from the pile to the wall. Shares of it. */
export const TRIP = 1050;
export const TRIPS = { over: 0.2, grab: 0.32, lift: 0.46, swing: 0.76 } as const;
/** Faster when more is waiting, so nobody ever waits for the crane. */
export const hurryFor = (waiting: number) => 1 + Math.max(0, waiting - 1) * 0.9;

/** What a wall is made of. */
export type Material = 'planks' | 'bricks' | 'plates' | 'stones' | 'shingles';
const BUILT_OF: Record<LanguageId, [Material, hue: number]> = {
  // The numbers are places in the theme's eight colors for agents, which keep their family in every theme.
  typescript: ['bricks', 1],
  javascript: ['bricks', 4],
  python: ['planks', 1],
  go: ['stones', 5],
  java: ['bricks', 0],
  swift: ['shingles', 0],
  rust: ['plates', 4],
  c: ['stones', 1],
  cpp: ['stones', 6],
  objc: ['stones', 5],
  csharp: ['bricks', 3],
  kotlin: ['bricks', 6],
  scala: ['stones', 0],
  dart: ['shingles', 5],
  php: ['planks', 3],
  ruby: ['shingles', 0],
  lua: ['planks', 1],
  elixir: ['shingles', 3],
  gdscript: ['planks', 5],
  shell: ['plates', 7],
  powershell: ['plates', 1],
  zig: ['plates', 4],
  html: ['shingles', 0],
  css: ['shingles', 1],
  scss: ['shingles', 6],
  less: ['shingles', 1],
  other: ['planks', 2],
};
/** Without a language it's made of plain boards. */
export const builtOf = (language: LanguageId | null): { material: Material; hue: number | null } => {
  const [material, hue] = language ? BUILT_OF[language] : (['planks', null] as const);
  return { material, hue };
};

/**
 * Setting it down, in milliseconds. The questions fold away while the crane takes hold. The view opens out
 * with the building on the hook, the crane lowers it onto its lot, its sign goes up and its light goes on.
 * After a moment of rest, in through the door.
 */
export const BEATS = {
  across: 640,
  covered: 660,
  hooked: 260,
  lifted: 760,
  opens: 380,
  opened: 2080,
  signs: 1760,
  lowers: 1980,
  lands: 2380,
  sign: 2420,
  light: 2580,
  /** From here on it waits until the project is open. */
  in: 2900,
  inside: 3700,
} as const;
/** The end, when somebody doesn't want to see it. */
export const LEAVES = 280;
/** Going back to the questions when the project couldn't be made, so many times faster. */
export const BACK = 2.6;

export interface View {
  zoom: number;
  /** Where the building's middle is seen, in dots from the left. */
  at: number;
  /** How many dots lower the ground is than on the home screen. */
  down: number;
}
/** From the site to the town. Straight away from it, like a camera on rails. */
export function viewOut(time: number, site: View, home: number): View {
  const t = easeBoth(clamp((time - BEATS.opens) / (BEATS.opened - BEATS.opens)));
  if (t >= 1) return { zoom: 1, at: home, down: 0 };
  const zoom = site.zoom ** (1 - t);
  const near = site.zoom > 1 ? (zoom - 1) / (site.zoom - 1) : 1 - t;
  return { zoom, at: lerp(home, site.at, near), down: site.down * near };
}
/** From the town through the door, until there's nothing but the door. In dots. */
export function viewIn(
  time: number,
  screen: { width: number; height: number; ground: number },
  /** The door's middle from the building's middle, and its size. */
  door: { x: number; up: number; width: number; height: number },
  home: number,
): View {
  const t = clamp((time - BEATS.in) / (BEATS.inside - BEATS.in));
  if (t <= 0) return { zoom: 1, at: home, down: 0 };
  const most = Math.max(screen.width / door.width, screen.height / door.height) * 1.15;
  const zoom = most ** (easeIn(t) * 0.55 + t * 0.45);
  const turn = easeBoth(clamp(t * 1.5));
  const middle = door.up + door.height / 2;
  const x = lerp(home + door.x, screen.width / 2, turn);
  const y = lerp(screen.ground - middle, screen.height / 2, turn);
  return { zoom, at: x - door.x * zoom, down: y + middle * zoom - screen.ground };
}
/** How high the building hangs, as a share of the highest. */
export const hangsAt = (time: number): number => {
  if (time < BEATS.lowers) return easeBoth(clamp((time - BEATS.hooked) / (BEATS.lifted - BEATS.hooked)));
  return 1 - easeIn(clamp((time - BEATS.lowers) / (BEATS.lands - BEATS.lowers)));
};
/** How far the picture has spread over the questions. */
export const spreadAt = (time: number): number => easeOut(clamp(time / BEATS.across));
