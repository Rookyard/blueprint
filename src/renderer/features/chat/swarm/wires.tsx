/** The wires between a goal and the agents working on it. */
import { type RefObject, useEffect, useState } from 'react';
import css from './Swarm.module.css';

export interface WireEnd {
  id: string;
  color: string;
  /** Drawn as a dashed line: nobody is there yet. */
  loose?: boolean;
}
interface Shape {
  /** The wires share one line down the side, so they share one color too. */
  down: boolean;
  width: number;
  height: number;
  paths: Record<string, string>;
}
const round = (n: number) => Math.round(n * 2) / 2;

/** From the goal's right side to an agent, or down its left side when there's no room beside it. */
export function wirePath(from: DOMRect, to: DOMRect, base: DOMRect): string {
  const y1 = round(to.top - base.top + 17);
  const x1 = round(to.left - base.left);
  if (to.left > from.right) {
    const x0 = round(from.right - base.left);
    const y0 = round(from.top - base.top + 17);
    const bend = Math.max(18, (x1 - x0) / 2);
    return `M ${x0} ${y0} C ${x0 + bend} ${y0} ${x1 - bend} ${y1} ${x1} ${y1}`;
  }
  const x0 = round(from.left - base.left + 10);
  const y0 = round(from.bottom - base.top);
  return `M ${x0} ${y0} V ${y1 - 8} Q ${x0} ${y1} ${x0 + 8} ${y1} H ${x1}`;
}

/** Put it in a positioned box that has one `[data-goal]` and a `[data-lane]` per end. */
export function Wires({ box, ends }: { box: RefObject<HTMLDivElement | null>; ends: WireEnd[] }) {
  const [shape, setShape] = useState<Shape>({ down: false, width: 0, height: 0, paths: {} });
  const key = ends.map((e) => e.id).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: other ends mean other elements to measure
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const measure = () => {
      const base = root.getBoundingClientRect();
      const goal = root.querySelector('[data-goal]')?.getBoundingClientRect();
      if (!goal) return;
      const paths: Record<string, string> = {};
      let down = false;
      for (const lane of root.querySelectorAll<HTMLElement>('[data-lane]')) {
        const at = lane.getBoundingClientRect();
        down ||= at.left <= goal.right;
        paths[lane.dataset.lane ?? ''] = wirePath(goal, at, base);
      }
      setShape({ down, width: base.width, height: base.height, paths });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(root);
    for (const el of root.querySelectorAll('[data-goal], [data-lane]')) watch.observe(el);
    return () => watch.disconnect();
  }, [box, key]);
  return (
    <svg className={css.wires} width={shape.width} height={shape.height} aria-hidden="true">
      {ends.map((end) => (
        <path
          key={end.id}
          d={shape.paths[end.id] ?? ''}
          stroke={end.loose || shape.down ? 'var(--line-2)' : end.color}
          strokeDasharray={end.loose && !shape.down ? '4 4' : undefined}
        />
      ))}
    </svg>
  );
}
