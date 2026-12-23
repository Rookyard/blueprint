/** What every picture is put together from: a sheet of paper, boxes, wires and words, in the app's inks. */
import type { Icon } from '@phosphor-icons/react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { kindIcon } from '../../../src/renderer/features/blueprint/kindIcon';
import type { BoxKind } from '../../../src/renderer/features/blueprint/model/scene';
import type { Theme } from '../../../src/renderer/styles/themes';
import { Letters, num, type Voice, widthOf } from './type';

export type Kind = Extract<
  BoxKind,
  'function' | 'component' | 'hook' | 'class' | 'value' | 'file' | 'area' | 'folder'
>;

export interface Point {
  x: number;
  y: number;
}
export interface BoxPlan extends Point {
  w: number;
  name: string;
  kind: Kind;
  /** What color it gets. An area takes the color of what's in it. */
  tint?: Kind;
  size?: number;
  /** Lines in the box: a word, with the small blocks of what's inside. */
  rows?: Array<{ text?: string; blocks?: Kind[]; bar?: number }>;
  /** Only the head. */
  short?: boolean;
  mono?: 0 | 1;
}

/** Movement, as CSS. `from` is where it starts: the picture without movement is always the finished one. */
export interface Move {
  from: string;
  ms: number;
  delay?: number;
  ease?: string;
}

export class Sheet {
  private letters = new Letters();
  private body: string[] = [];
  private defs: string[] = [];
  private rules: string[] = [];
  private moves = 0;
  constructor(
    readonly theme: Theme,
    readonly width: number,
    readonly height: number,
    readonly title: string,
  ) {}
  get colors() {
    return this.theme.colors;
  }
  add(...parts: string[]) {
    this.body.push(...parts);
  }
  define(part: string) {
    this.defs.push(part);
  }
  /** Rules that only count for people who didn't ask for calm. */
  moving(rule: string) {
    this.rules.push(rule);
  }
  /** Comes in once, and is there from then on. Gives back the class. */
  enter({ from, ms, delay = 0, ease = 'cubic-bezier(.2,.8,.2,1)' }: Move): string {
    const name = `m${(this.moves++).toString(36)}`;
    this.rules.push(
      `@keyframes ${name}{from{${from}}}.${name}{animation:${name} ${ms}ms ${ease} ${delay}ms backwards}`,
    );
    return name;
  }
  /** Goes round and round. */
  loop(frames: string, ms: number, { delay = 0, ease = 'linear' }: { delay?: number; ease?: string } = {}) {
    const name = `m${(this.moves++).toString(36)}`;
    this.rules.push(
      `@keyframes ${name}{${frames}}.${name}{animation:${name} ${ms}ms ${ease} ${delay}ms infinite}`,
    );
    return name;
  }

  text(
    text: string,
    x: number,
    y: number,
    voice: Voice,
    fill = this.colors.ink,
    at: 'left' | 'middle' | 'right' = 'left',
  ) {
    const wide = at === 'left' ? 0 : widthOf(text, voice) * (at === 'middle' ? 0.5 : 1);
    return this.letters.set(text, x - wide, y, voice, fill);
  }
  lines(
    text: string[],
    x: number,
    y: number,
    voice: Voice,
    fill?: string,
    at?: 'left' | 'middle' | 'right',
    leading = 1.3,
  ) {
    return text.map((line, i) => this.text(line, x, y + i * voice.size * leading, voice, fill, at)).join('');
  }
  /** An icon of the app, from its top left corner. */
  icon(icon: Kind | Icon, x: number, y: number, size: number, fill: string) {
    const shape = typeof icon === 'string' ? kindIcon(icon) : icon;
    return `<path transform="translate(${num(x)} ${num(y)}) scale(${num(size / 256, 4)})" fill="${fill}" d="${outlineOf(shape)}"/>`;
  }
  tint(kind: Kind): string {
    const c = this.colors;
    return {
      function: c.boxFunction,
      component: c.boxComponent,
      hook: c.boxHook,
      class: c.boxClass,
      value: c.boxValue,
      file: c.boxFile,
      folder: c.boxFile,
      area: c.boxFile,
    }[kind];
  }

  /** A box like in the blueprint. Its pins sit in the middle of the head. */
  box(plan: BoxPlan): string {
    const { x, y, w, name, kind, tint = kind, size = 24, rows = [], short, mono = 1 } = plan;
    const c = this.colors;
    const { head, height, row } = measure(plan);
    const r = size * 0.42;
    const k = size / 24;
    const fill = this.tint(tint);
    const top = short
      ? `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(head)}" rx="${num(r)}" fill="${fill}"/>`
      : `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(height)}" rx="${num(r)}" fill="${c.panel}"/>` +
        `<path d="M${num(x)} ${num(y + head)}v${num(r - head)}a${num(r)} ${num(r)} 0 0 1 ${num(r)}-${num(r)}h${num(w - 2 * r)}a${num(r)} ${num(r)} 0 0 1 ${num(r)} ${num(r)}v${num(head - r)}z" fill="${fill}"/>` +
        `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(height)}" rx="${num(r)}" fill="none" stroke="${c.line2}" stroke-width="${num(1.5 * k)}"/>`;
    let inside =
      this.icon(kind, x + size * 0.5, y + (head - size) / 2, size, c.boxInk) +
      this.text(name, x + size * 1.72, y + head / 2 + size * 0.345, { size, weight: 640, mono }, c.boxInk);
    for (const [i, line] of rows.entries()) {
      const middle = y + head + row * (i + 0.5) + size * 0.2;
      if (line.text)
        inside += this.text(
          line.text,
          x + size * 0.6,
          middle + size * 0.31,
          { size: size * 0.9, weight: 480, mono: 1 },
          c.ink,
        );
      if (line.bar)
        inside += `<rect x="${num(x + size * 0.6)}" y="${num(middle - size * 0.16)}" width="${num(line.bar)}" height="${num(size * 0.32)}" rx="${num(size * 0.1)}" fill="${c.line2}"/>`;
      for (const [j, block] of (line.blocks ?? []).toReversed().entries()) {
        const bw = size * 0.42;
        inside += `<rect x="${num(x + w - size * 0.6 - bw - j * (bw + size * 0.14))}" y="${num(middle - size * 0.36)}" width="${num(bw)}" height="${num(size * 0.72)}" rx="${num(size * 0.1)}" fill="${this.tint(block)}"/>`;
      }
    }
    return top + inside;
  }

  /** The way of a wire: flat where it leaves and arrives, like in the blueprint. */
  way(from: Point, to: Point, bend = 0.5): string {
    const reach = Math.max(24, Math.abs(to.x - from.x) * bend);
    return `M${num(from.x)} ${num(from.y)}C${num(from.x + reach)} ${num(from.y)} ${num(to.x - reach)} ${num(to.y)} ${num(to.x)} ${num(to.y)}`;
  }
  wire(
    d: string,
    {
      color = this.colors.ink3,
      width = 3,
      delay,
      ms = 700,
    }: { color?: string; width?: number; delay?: number; ms?: number } = {},
  ) {
    const name =
      delay === undefined
        ? ''
        : ` class="${this.enter({ from: 'stroke-dashoffset:1', ms, delay, ease: 'cubic-bezier(.65,0,.25,1)' })}"`;
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" pathLength="1" stroke-dasharray="1 1"${name}/>`;
  }
  pin(at: Point, color: string, size = 6, ring = this.colors.panel) {
    return `<circle cx="${num(at.x)}" cy="${num(at.y)}" r="${size}" fill="${color}" stroke="${ring}" stroke-width="2.5"/>`;
  }
  arrow(at: Point, color: string, size = 9, turn = 0) {
    return `<path transform="translate(${num(at.x)} ${num(at.y)}) rotate(${turn})" d="M${-size * 1.5}-${size}L0 0L${-size * 1.5} ${size}z" fill="${color}"/>`;
  }
  /** The drafting table: the panel's paper with its loose dots. Words above `from` get plain paper. */
  table(from = 0, gap = 32) {
    const c = this.colors;
    this.define(
      `<clipPath id="table"><rect width="${this.width}" height="${this.height}" rx="22"/></clipPath>`,
    );
    let dots = '';
    for (let y = gap; y < this.height; y += gap) if (y > from) dots += `M${gap - 1.5} ${y}H${this.width - 9}`;
    return (
      `<rect x="1.5" y="1.5" width="${this.width - 3}" height="${this.height - 3}" rx="21" fill="${c.panel2}" stroke="${c.line2}" stroke-width="3"/>` +
      `<path clip-path="url(#table)" d="${dots}" stroke="${c.line2}" stroke-width="3" stroke-dasharray="3 ${gap - 3}" opacity=".7"/>`
    );
  }

  toString(): string {
    const style = this.rules.length
      ? `<style>@media (prefers-reduced-motion:no-preference){${this.rules.join('')}}</style>`
      : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.width} ${this.height}" width="${this.width}" height="${this.height}" role="img" aria-label="${escaped(this.title)}"><title>${escaped(this.title)}</title>${style}<defs>${this.letters.defs()}${this.defs.join('')}</defs>${this.body.join('')}</svg>\n`;
  }
}
const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

export function measure({ size = 24, rows = [], short }: Pick<BoxPlan, 'size' | 'rows' | 'short'>) {
  const head = size * 1.75;
  const row = size * 1.3;
  return { head, row, height: short ? head : head + rows.length * row + size * 0.5 };
}
/** How wide a box has to be for its name. */
export const fits = (name: string, size = 24, mono = 1) =>
  Math.ceil(widthOf(name, { size, weight: 640, mono }) + size * 2.4);

/** The outline of an icon of the app, in a square of 256. */
export function outlineOf(icon: Icon, weight: 'bold' | 'fill' | 'regular' = 'bold'): string {
  const markup = renderToStaticMarkup(createElement(icon, { weight }));
  return [...markup.matchAll(/ d="([^"]+)"/g)].map((found) => found[1]).join('');
}
