/**
 * Plays the opening on a `Field`. The wire, boxes and cursor are dots in the picture itself. The
 * letters are real type on top, so they can relax from code letterforms into the friendly ones.
 * Everything follows the field's clock, so it pauses with the window and never jumps after a stall.
 */
import type { Field, LayerFrame } from '../../field';
import { ink, mix, type Shape, threshold } from '../../field/dots';
import type { Theme } from '../../styles/themes';
import { cursorAt, drawBox, drawFalling, drawWire, headOf, type Inks } from './paint';
import {
  BEATS,
  between,
  columns,
  easeBoth,
  easeOut,
  GATHER,
  lerp,
  type Plan,
  penEase,
  placeWord,
  planWire,
  shuffled,
  type Word,
} from './score';

export interface Options {
  /** An empty element that fills the same space as the field. */
  stage: HTMLElement;
  field: Field;
  theme: Theme;
  name: string;
  calm: boolean;
  /** The project whose house lights up first. */
  first?: string;
  /** The ink the window already has. It turns into the opening's own while the cursor blinks. */
  from?: string;
  /** The sky starts to show. */
  onSky?: () => void;
  /** Time for the next room to come in. */
  onDone: () => void;
  /** The last bit of the opening has left the screen. */
  onGone: () => void;
}
export interface Playing {
  /** Goes to the end quickly, from a point in the picture (in CSS pixels) if there is one. */
  skip: (point?: { x: number; y: number }) => void;
  stop: () => void;
}

/** The ink the window starts on, and the ink of the wire. Dark in every theme, so the sky is a lamp coming on. */
export function openingInks(theme: Theme): { paper: string; line: string; cursor: string } {
  const { colors, sky } = theme;
  const paper = theme.dark ? (sky.bands[0] ?? colors.frame) : colors.frameInk;
  const line = theme.dark ? colors.frameInk : colors.frame;
  // A black sun can't be seen on black paper, so its cursor starts as the ink of the wire.
  return { paper, line, cursor: distance(sky.sun, paper) > 90 ? sky.sun : line };
}
function distance(a: string, b: string) {
  const parts = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const [x, y] = [parts(a), parts(b)];
  return Math.max(...x.map((v, i) => Math.abs(v - (y[i] ?? 0))));
}

const LEAVE = 210;
/** The word is half gone when the next room comes in, so the two are never read through each other. */
const MAKES_WAY = 170;
const LEAVE_STAGGER = 16;

interface Letter {
  el: HTMLElement;
  char: string;
  /** Middle of the letter in the finished word, as a share of the type size, from the word's middle. */
  at: number;
  shown: string;
  look: string;
  color: string;
  /** Its size on the screen, measured once when it starts to leave. */
  box: { width: number; height: number };
}

export function play(options: Options): Playing {
  const { stage, field, theme, name, onSky, onDone, onGone } = options;
  if (options.calm) return playCalm(options);

  const colors = openingInks(theme);
  const inks: Inks = { paper: ink(colors.paper), line: ink(colors.line), cursor: ink(colors.cursor) };
  const letters = setLetters(stage, name);
  let word: Word = { size: 0, x: 0, y: 0 };
  let ems = 0;
  let plan: Plan | null = null;
  let wire: ReturnType<typeof columns> | null = null;
  let laidOut = '';
  let time = 0;
  let ready = false;
  let over = false;
  let leaving = -1;
  let cursor: Shape | null = null;
  const passed = { sky: false, town: false, sun: false, leave: false, over: false };

  /** The middle of the word, as shares of the window. The sky prints out from here. */
  const middle = () => {
    const { width, height, size } = field.measure();
    return { x: word.x / (width * size), y: word.y / (height * size) };
  };
  const layOut = () => {
    const { width, height, size } = field.measure();
    const key = `${width}x${height}x${size}`;
    if (key === laidOut) return;
    laidOut = key;
    plan = planWire(letters.length, width, height);
    wire = columns(plan.path, width);
    word = placeFor(field, ems);
    stage.style.fontSize = `${word.size}px`;
  };
  const cursorNow = (wires: Plan): Shape => {
    const { height, size } = field.measure();
    const em = word.size / size;
    const end = {
      x: word.x / size + (em * ems) / 2 + em * 0.24,
      y: word.y / size,
      w: em * 0.15,
      h: em * 0.36,
      round: 0,
    };
    return cursorAt(time, wires, { word: end, sun: field.sunSpot() }, height);
  };

  const leave = () => {
    passed.leave = true;
    leaving = time;
    for (const l of letters) l.box = { width: l.el.offsetWidth, height: l.el.offsetHeight };
  };
  const handOver = () => {
    if (passed.over) return;
    passed.over = true;
    onDone();
  };
  /** Everything that happens at a moment, before the picture for that moment is drawn. */
  const move = (delta: number) => {
    layOut();
    if (!plan) return;
    if (ready) time += delta;
    if (options.from && !passed.sky && time < BEATS.draw + 100)
      field.setBlank(mix(ink(options.from), inks.paper, between(time, 40, BEATS.draw - 40)));
    if (time >= BEATS.sky && !passed.sky) {
      passed.sky = true;
      field.hideTown();
      field.setSky(theme.sky, {
        wipe: 'spread',
        ms: BEATS.skyDone - BEATS.sky,
        origin: middle(),
      });
      onSky?.();
    }
    if (time >= BEATS.town && !passed.town) {
      passed.town = true;
      field.growTown(BEATS.townGrows, { from: 0.5, first: options.first });
    }
    if (time >= BEATS.sun && !passed.sun) {
      passed.sun = true;
      field.borrowSun(null);
    }
    // Where the sky is printed the field draws it, behind the hills. The rest is drawn below.
    cursor = passed.sun ? null : cursorNow(plan);
    if (cursor && passed.sky) field.borrowSun(cursor);
    if (time >= BEATS.leave - MAKES_WAY && !passed.leave) leave();
    if (leaving >= 0 && time >= leaving + MAKES_WAY) handOver();
  };

  const draw = (frame: LayerFrame) => {
    if (!plan || !wire) return;
    const { dots, printed } = frame;
    if (time < BEATS.gather) {
      drawWire(dots, plan, penEase(between(time, BEATS.draw, BEATS.drawn)) * plan.length, inks.line);
    } else if (time < BEATS.skyDone) {
      drawFalling(frame, plan, wire, time, inks.line);
    }
    if (time < BEATS.gather + 400) {
      for (const [i, slot] of plan.slots.entries())
        drawBox(dots, slot, plan.box, time, BEATS.gather + i * 9, inks);
    }
    const blink = time > BEATS.blinkOff && time < BEATS.blinkOn;
    if (cursor && !blink) dots.block(cursor, inks.cursor, (x, y) => !passed.sky || !printed(x, y));

    placeLetters(frame, plan);
    if (leaving >= 0 && time > leaving + LEAVE + letters.length * LEAVE_STAGGER) finish();
  };

  /** The ink of the word changes exactly where the sky is printed under it, right through the letters. */
  const colorLetter = (letter: Letter, x: number, y: number, size: number) => {
    const dark = theme.colors.frameInk;
    const circle = passed.sky && dark !== colors.line ? field.printedCircle() : null;
    let color = passed.sky ? dark : colors.line;
    if (circle) {
      const dx = circle.x * size - x;
      const dy = circle.y * size - y;
      const r = circle.r * size;
      const away = Math.hypot(dx, dy);
      if (away - word.size > r) color = colors.line;
      else if (away + word.size > r) {
        const at = `calc(50% + ${dx.toFixed(1)}px) calc(50% + ${dy.toFixed(1)}px)`;
        const { style } = letter.el;
        style.color = 'transparent';
        style.backgroundImage = `radial-gradient(circle at ${at}, ${dark} ${r.toFixed(1)}px, ${colors.line} ${r.toFixed(1)}px)`;
        style.backgroundClip = 'text';
        letter.color = '';
        return;
      }
    }
    if (color === letter.color) return;
    letter.color = color;
    letter.el.style.backgroundImage = 'none';
    letter.el.style.color = color;
  };
  const placeLetters = ({ size }: LayerFrame, wires: Plan) => {
    const small = (wires.box * size * 0.6) / word.size;
    for (const [i, letter] of letters.entries()) {
      const slot = wires.slots[i];
      if (!slot) continue;
      const since = time - slot.opens - 110;
      const text = shuffled(letter.char, i, since, BEATS.gather - 200 - slot.opens);
      if (text !== letter.shown) {
        letter.shown = text;
        letter.el.textContent = text;
      }
      if (since < 0) continue;
      const start = BEATS.gather + 20 + i * 8;
      const t = between(time, start, start + GATHER);
      // Sideways and up or down at different paces, so each letter travels in a curve.
      const x = lerp(slot.x * size + size / 2, word.x + letter.at * word.size, easeBoth(t));
      const y = lerp((slot.y + headOf(wires.box) / 2) * size, word.y, easeOut(t * 1.1));
      const scale = lerp(small, 1, easeBoth(t));
      // The letterforms relax while they travel. In steps, so few shapes have to be cut.
      const relax = Math.round(easeBoth(between(t, 0.15, 1)) * 14) / 14;
      const look = `--mono:${(1 - relax).toFixed(2)};--casl:${relax.toFixed(2)};font-weight:${Math.round(560 + relax * 140)}`;
      if (look !== letter.look) {
        letter.look = look;
        letter.el.style.cssText = look;
        letter.color = '';
      }
      letter.el.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) translate(-50%,-50%) scale(${scale.toFixed(4)})`;
      colorLetter(letter, x, y, size);
      if (leaving >= 0) {
        const gone = between(time, leaving + i * LEAVE_STAGGER, leaving + i * LEAVE_STAGGER + LEAVE);
        unprint(letter, gone, size, x, y);
      }
    }
  };

  const finish = () => {
    if (over) return;
    handOver();
    over = true;
    field.setLayer(null);
    stage.replaceChildren();
    onGone();
  };

  field.hideTown();
  field.setLayer({ move, draw });
  field.setBlank(options.from ?? colors.paper);
  whenTypeIsReady(name).then(() => {
    if (over) return;
    ems = measure(stage, letters);
    laidOut = '';
    ready = true;
  });

  return {
    skip(point) {
      if (over || passed.leave) return;
      if (!passed.sky || time < BEATS.sun) {
        passed.leave = true;
        // Print the finished picture over whatever is there, from where the person clicked.
        const { width, height, size } = field.measure();
        field.setLayer(null);
        field.borrowSun(null);
        field.growTown(0, { first: options.first });
        const origin = point ? { x: point.x / (width * size), y: point.y / (height * size) } : middle();
        field.setSky(theme.sky, { wipe: 'spread', ms: 460, origin });
        if (!passed.sky) onSky?.();
        passed.sky = true;
        passed.town = true;
        passed.sun = true;
        for (const l of letters) l.box = { width: l.el.offsetWidth, height: l.el.offsetHeight };
        const still = letters.map((l) => l.el.getBoundingClientRect());
        const started = performance.now();
        const step = () => {
          if (over) return;
          const t = (performance.now() - started) / 200;
          for (const [i, letter] of letters.entries()) {
            const box = still[i];
            if (box) unprint(letter, t, size, box.x + box.width / 2, box.y + box.height / 2);
          }
          if (t < 1) requestAnimationFrame(step);
          else finish();
        };
        step();
        return;
      }
      leave();
    },
    stop() {
      if (over) return;
      over = true;
      field.setLayer(null);
      field.borrowSun(null);
      // Another room may need this sky right now, so never leave it blank or empty.
      if (!passed.sky) field.setSky(theme.sky);
      if (!passed.town) field.growTown(0);
      stage.replaceChildren();
    },
  };
}

/** Without movement: the finished picture comes up out of the dark, stays a moment, and is there. */
function playCalm({ stage, field, theme, name, from, onSky, onDone, onGone }: Options): Playing {
  const paper = from ?? openingInks(theme).paper;
  const letters = setLetters(stage, name);
  const wordmark = document.createElement('div');
  const cover = document.createElement('div');
  cover.style.cssText = `position:absolute;inset:0;background:${paper}`;
  wordmark.style.cssText = 'position:absolute;inset:0;opacity:0';
  wordmark.append(...letters.map((l) => l.el));
  stage.replaceChildren(cover, wordmark);
  field.growTown(0);

  let over = false;
  let timer = 0;
  const fade = (el: HTMLElement, from: number, to: number, ms: number, delay = 0) =>
    el.animate([{ opacity: from }, { opacity: to }], {
      duration: ms,
      delay,
      easing: 'ease-in-out',
      fill: 'both',
    });
  const leave = (ms: number) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    onDone();
    fade(cover, Number(getComputedStyle(cover).opacity), 0, ms);
    fade(wordmark, Number(getComputedStyle(wordmark).opacity), 0, ms);
    timer = window.setTimeout(() => {
      stage.replaceChildren();
      onGone();
    }, ms);
  };
  whenTypeIsReady(name).then(() => {
    if (over) return;
    const ems = measure(stage, letters);
    const word = placeFor(field, ems);
    stage.style.fontSize = `${word.size}px`;
    for (const letter of letters) {
      letter.el.textContent = letter.char;
      letter.el.style.cssText = `--mono:0;--casl:1;font-weight:700;color:${theme.colors.frameInk};transform:translate(${word.x + letter.at * word.size}px,${word.y}px) translate(-50%,-50%)`;
    }
    onSky?.();
    fade(cover, 1, 0, 800);
    fade(wordmark, 0, 1, 700, 250);
    timer = window.setTimeout(() => leave(300), 1900);
  });
  return {
    skip: () => leave(160),
    stop() {
      over = true;
      clearTimeout(timer);
      stage.replaceChildren();
    },
  };
}

function placeFor(field: Field, ems: number): Word {
  const { width, height, size } = field.measure();
  const sun = field.sunSpot();
  return placeWord(ems, width * size, height * size, { y: sun.y * size, r: sun.r * size });
}

function setLetters(stage: HTMLElement, name: string): Letter[] {
  const letters = [...name].map((char) => {
    const el = document.createElement('span');
    return { el, char, at: 0, shown: '', look: '', color: '', box: { width: 0, height: 0 } };
  });
  stage.replaceChildren(...letters.map((l) => l.el));
  return letters;
}

/** The big word's type, from the app's own files, so it's a moment at most. */
async function whenTypeIsReady(name: string) {
  const load = document.fonts?.load("700 40px 'Recursive Variable'", name);
  await Promise.race([load, new Promise((resolve) => setTimeout(resolve, 1200))]).catch(() => {});
}

/** Finds where each letter sits in the finished word. Answers how wide the word is, in type sizes. */
function measure(stage: HTMLElement, letters: Letter[]): number {
  const ruler = document.createElement('div');
  ruler.style.cssText =
    'position:absolute;visibility:hidden;white-space:pre;font-size:100px;font-weight:700;letter-spacing:-0.02em;--mono:0;--casl:1';
  ruler.textContent = letters.map((l) => l.char).join('');
  stage.append(ruler);
  const text = ruler.firstChild;
  const whole = ruler.getBoundingClientRect();
  // With the interface scale turned up, measured pixels aren't CSS pixels.
  const unit = (whole.width / Math.max(1, ruler.offsetWidth)) * 100;
  let from = 0;
  for (const letter of letters) {
    if (!text) break;
    const range = document.createRange();
    range.setStart(text, from);
    from += letter.char.length;
    range.setEnd(text, from);
    const box = range.getBoundingClientRect();
    letter.at = (box.x + box.width / 2 - whole.x - whole.width / 2) / unit;
  }
  ruler.remove();
  return whole.width / unit;
}

/** Takes a letter away dot by dot, on the same grid the sky is printed on. */
function unprint({ el, box }: Letter, gone: number, size: number, x: number, y: number) {
  if (gone <= 0) return;
  if (gone >= 1) {
    el.style.visibility = 'hidden';
    return;
  }
  const tile = size * 8;
  const left = x - box.width / 2;
  const top = y - box.height / 2;
  const { style } = el;
  style.maskImage = screenOf(Math.min(7, Math.floor(gone * 8)));
  style.maskSize = `${tile}px ${tile}px`;
  style.maskPosition = `${-(left % tile)}px ${-(top % tile)}px`;
  style.imageRendering = 'pixelated';
}
const screens: string[] = [];
/** A little tile of dots with fewer and fewer of them left. */
function screenOf(level: number): string {
  const known = screens[level];
  if (known) return known;
  let dots = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) if (threshold(x, y) >= (level + 1) / 9) dots += `M${x} ${y}h1v1h-1z`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges"><path d="${dots}"/></svg>`;
  const made = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  screens[level] = made;
  return made;
}
