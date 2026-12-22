/**
 * The moment between together and apart. The code is cut into strips that slide away from each
 * other, then each strip folds up under its name. Played backwards, it closes again.
 * Only transforms and opacity move.
 */
import { animate } from 'motion/react';
import { useLayoutEffect, useRef } from 'react';
import type { Part } from '../../../shared';
import { CodeBox } from '../editor/public';
import { looks } from './kinds';
import css from './Parts.module.css';
import { type Slice, type Subject, slicesOf, wholeLines } from './slices';

const BOTH = [0.65, 0, 0.25, 1] as const;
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
  const slices = slicesOf(subject.range, parts);
  // biome-ignore lint/correctness/useExhaustiveDependencies: plays once, when it appears
  useLayoutEffect(() => {
    const box = root.current;
    if (!box) return;
    const strips = [...box.querySelectorAll<HTMLElement>('[data-strip]')];
    const names = strips.map((s) => s.querySelector<HTMLElement>('[data-name]'));
    const codes = strips.map((s) => s.querySelector<HTMLElement>('[data-code]'));
    // How far each strip is from where it sits when the code is in one piece.
    let edge = 0;
    const gaps = codes.map((code, i) => {
      if (!code) return 0;
      const first = code.querySelector<HTMLElement>('[data-line]') ?? code;
      const rows = code.querySelectorAll<HTMLElement>('[data-line]');
      const last = rows[rows.length - 1] ?? code;
      const top = first.getBoundingClientRect().top;
      const bottom = last.getBoundingClientRect().bottom;
      if (i === 0) edge = top;
      const gap = edge - top;
      edge += bottom - top;
      return gap;
    });
    let stopped = false;
    const running: Array<{ stop: () => void }> = [];
    const play = (...args: Parameters<typeof animate>) => {
      const one = animate(...args);
      running.push(one);
      return one;
    };
    const run = async () => {
      if (way === 'apart') {
        strips.forEach((s, i) => {
          s.style.transform = shift(gaps[i] ?? 0);
        });
        for (const n of names) if (n) n.style.opacity = '0';
        const slide = { duration: 0.42, ease: BOTH };
        await Promise.all([
          ...strips.map((s, i) => play(s, { transform: [shift(gaps[i] ?? 0), shift(0)] } as never, slide)),
          ...names.map((n) => n && play(n, { opacity: [0, 1] } as never, { duration: 0.2, delay: 0.22 })),
        ]);
      } else {
        for (const c of codes) if (c) c.style.opacity = '0';
        const back = { duration: 0.24, ease: BOTH };
        await Promise.all([
          ...strips.map((s) => {
            const id = s.dataset.piece ?? '';
            const was = from?.get(id);
            const start = was === undefined ? 0 : near(was - s.getBoundingClientRect().top);
            return play(s, { transform: [shift(start), shift(0)] } as never, back);
          }),
          ...codes.map((c) => c && play(c, { opacity: [0, 1] } as never, { duration: 0.2, delay: 0.08 })),
        ]);
        if (stopped) return;
        const close = { duration: 0.36, ease: BOTH };
        await Promise.all([
          ...strips.map((s, i) => play(s, { transform: [shift(0), shift(gaps[i] ?? 0)] } as never, close)),
          ...names.map((n) => n && play(n, { opacity: 0 } as never, { duration: 0.11 })),
        ]);
      }
      if (!stopped) done.current(spotsIn(box));
    };
    void run();
    return () => {
      stopped = true;
      for (const one of running) one.stop();
    };
  }, []);
  return (
    <div ref={root} className={css.slices} aria-hidden="true">
      {slices.map((slice) => (
        <Strip key={slice.from} slice={slice} subject={subject} text={text} />
      ))}
    </div>
  );
}

function Strip({ slice, subject, text }: { slice: Slice; subject: Subject; text: string }) {
  const { part, from, to } = slice;
  const look = part && looks[part.kind];
  const range = wholeLines({ start: { line: from, column: 0 }, end: { line: to, column: 0 } });
  return (
    <div className={css.strip} data-strip data-piece={part?.id}>
      {part && look && (
        <div className={css.stripName} data-name>
          <span className={css.tab} style={{ background: look.color }}>
            <look.icon size={15} />
          </span>
          <span className={css.label}>{part.label}</span>
        </div>
      )}
      <div data-code>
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
