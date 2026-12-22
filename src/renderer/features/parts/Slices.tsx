/**
 * The moment between together and apart. The code is cut into strips that slide away from each
 * other, then each strip folds up under its name. Played backwards, it closes again.
 * Only transforms and opacity move.
 */
import { useLayoutEffect, useRef } from 'react';
import type { Part } from '../../../shared';
import { useGraph } from '../../state/graph';
import { useSettings } from '../../state/settings';
import { CodeBox } from '../editor/public';
import { lookOf } from './kinds';
import css from './Parts.module.css';
import { indentOf, ownBox, type Slice, type Subject, slicesOf, wholeLines, wordsFor } from './slicing';
import { Words } from './Words';

const BOTH = 'cubic-bezier(0.65, 0, 0.25, 1)';
/** Where every piece's name is on screen, by part. */
export type Spots = Map<string, number>;
export function spotsIn(root: HTMLElement | null): Spots {
  const spots: Spots = new Map();
  for (const el of root?.querySelectorAll<HTMLElement>('[data-piece]') ?? []) {
    const id = el.dataset.piece;
    if (id && !spots.has(id)) spots.set(id, el.getBoundingClientRect().top);
  }
  return spots;
}

const timing = (duration: number) => ({ duration, easing: BOTH, fill: 'both' as const });
const shift = (n: number) => `translateY(${n}px)`;
/** Pieces that are far away come from just outside the window, not from a mile below. */
const near = (n: number) => Math.max(-innerHeight, Math.min(innerHeight, n));

export function Slices({
  subject,
  text,
  parts,
  way,
  from,
  onDone,
}: {
  subject: Subject;
  text: string;
  parts: Part[];
  way: 'apart' | 'together';
  /** For closing: where the names were. */
  from?: Spots;
  onDone: (spots: Spots) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const tab = useSettings((s) => s.editor.tabSize);
  const slices = slicesOf(subject.range, parts);
  const outer = indentOf(text, subject.range, tab);
  // biome-ignore lint/correctness/useExhaustiveDependencies: plays once, when it appears
  useLayoutEffect(() => {
    const box = root.current;
    if (!box) return;
    const strips = [...box.querySelectorAll<HTMLElement>('[data-strip]')].map((strip) => ({
      strip,
      name: strip.querySelector<HTMLElement>('[data-name]'),
      code: strip.querySelector<HTMLElement>('[data-code]'),
      /** Small pieces of code lose the indent they share, so each strip also moves in a little. */
      indent: Number(strip.dataset.indent ?? 0),
      /** How far it is from where it sits when the code is in one piece. */
      gap: 0,
    }));
    let edge: number | null = null;
    for (const s of strips) {
      const rows = s.code?.querySelectorAll<HTMLElement>('[data-line]');
      const first = rows?.[0] ?? s.code;
      const last = rows?.[rows.length - 1] ?? s.code;
      if (!s.code || !first || !last) continue;
      const top = first.getBoundingClientRect().top;
      // In one piece, the first line starts at the very top, where the names are now.
      edge ??= box.getBoundingClientRect().top + top - s.code.getBoundingClientRect().top;
      s.gap = edge - top;
      edge += last.getBoundingClientRect().bottom - top;
    }
    // The browser's own animations all start in the same frame, so the strips never cross.
    const running: Animation[] = [];
    const move = (el: HTMLElement | null, from: number, to: number, duration: number) =>
      el &&
      running.push(el.animate([{ transform: shift(from) }, { transform: shift(to) }], timing(duration)));
    // The code moves in and out, its line numbers stay in their column.
    const indent = (s: (typeof strips)[number], from: number, to: number, duration: number) => {
      if (from === to) return;
      for (const row of s.code?.querySelectorAll('[data-line]') ?? []) {
        if (row.childElementCount < 2) continue;
        const frames = [from, to].map((n) => ({ transform: `translateX(${n}ch)` }));
        const one = row.lastElementChild?.animate(frames, timing(duration));
        if (one) running.push(one);
      }
    };
    const fade = (el: HTMLElement | null, to: 0 | 1, duration: number, delay = 0) =>
      el && running.push(el.animate([{ opacity: 1 - to }, { opacity: to }], { ...timing(duration), delay }));
    const rest = () => Promise.all(running.map((a) => a.finished));
    const run = async () => {
      if (way === 'apart') {
        for (const s of strips) {
          move(s.strip, s.gap, 0, 420);
          indent(s, s.indent, 0, 420);
          fade(s.name, 1, 200, 220);
        }
      } else {
        for (const s of strips) {
          const was = from?.get(s.strip.dataset.piece ?? '');
          move(s.strip, was === undefined ? 0 : near(was - s.strip.getBoundingClientRect().top), 0, 240);
          fade(s.code, 1, 200, 60);
        }
        await rest();
        for (const s of strips) {
          move(s.strip, 0, s.gap, 380);
          indent(s, 0, s.indent, 380);
          fade(s.name, 0, 110);
        }
      }
      await rest();
      done.current(spotsIn(box));
    };
    let closed = false;
    // Whatever stops it halfway, the person ends up where they wanted to go.
    run().catch(() => {
      if (!closed) done.current(new Map());
    });
    return () => {
      closed = true;
      for (const one of running) one.cancel();
    };
  }, []);
  return (
    <div ref={root} className={css.slices} aria-hidden="true">
      {slices.map((slice) => (
        <Strip
          key={slice.from}
          slice={slice}
          subject={subject}
          text={text}
          indent={indentOf(text, linesAs(slice), tab) - outer}
        />
      ))}
    </div>
  );
}

const linesAs = ({ from, to }: Slice) =>
  wholeLines({ start: { line: from, column: 0 }, end: { line: to, column: 0 } });

function Strip({
  slice,
  subject,
  text,
  indent,
}: {
  slice: Slice;
  subject: Subject;
  text: string;
  indent: number;
}) {
  const { part } = slice;
  const symbols = useGraph((s) => s.graph.symbols);
  const own = part && ownBox(part, symbols, subject.path);
  const isMember = subject.kind === 'file' || subject.kind === 'class';
  const look = part && lookOf(part.kind, own?.kind, isMember);
  const range = linesAs(slice);
  return (
    <div className={css.strip} data-strip data-piece={part?.id} data-indent={indent}>
      {part && look && (
        <div className={css.stripName} data-name>
          <span className={css.tab} style={{ background: look.color }}>
            <look.icon size={15} />
          </span>
          <Words {...wordsFor(part, own, isMember)} />
        </div>
      )}
      <div data-code className={css.stripCode}>
        <CodeBox path={subject.path} range={range} text={text} fit />
      </div>
    </div>
  );
}

/** After the strips fold up: the pieces travel from where their names were to where they stay. */
export function settle(root: HTMLElement | null, spots: Spots): void {
  const seen = new Set<string>();
  for (const el of root?.querySelectorAll<HTMLElement>('[data-piece]') ?? []) {
    const id = el.dataset.piece ?? '';
    const was = spots.get(id);
    if (was === undefined || seen.has(id)) continue;
    seen.add(id);
    const start = near(was - el.getBoundingClientRect().top);
    el.animate([{ transform: shift(start) }, { transform: shift(0) }], {
      duration: 280,
      easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    });
  }
}
