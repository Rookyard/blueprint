import { type ComponentProps, type RefObject, useLayoutEffect, useState } from 'react';
import { type From, type Run, rectOf, wireBetween } from './opened-from';
import css from './Wire.module.css';

/** The wedge a wire ends in, the same as at the boxes in the blueprint. */
const WEDGE = { left: 0, top: 90, right: 180, bottom: 270 };

/** From what was pressed to the box that opened. It says where you are, and keeps still after that. */
export function Wire({
  from,
  box,
  color,
}: {
  from: From;
  box: RefObject<HTMLElement | null>;
  color: string;
}) {
  const [run, setRun] = useState<Run | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const draw = () => {
      if (!from.element.isConnected) return setRun(null);
      const head = element.querySelector<HTMLElement>('[data-head]')?.offsetHeight ?? 40;
      // Where it stands, not where it is on its way in.
      const { offsetLeft: x, offsetTop: y, offsetWidth, offsetHeight } = element;
      setRun(wireBetween(rectOf(from), new DOMRect(x, y, offsetWidth, offsetHeight), head));
    };
    draw();
    // The box grows with what's in it, and stays in the middle.
    const watch = new ResizeObserver(draw);
    watch.observe(element);
    window.addEventListener('resize', draw);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', draw);
    };
  }, [from, box]);
  if (!run) return null;
  const { start, end, side, path } = run;
  return (
    <svg className={css.wire} style={{ color }} aria-hidden="true">
      <path className={css.edge} d={path} />
      <path className={css.line} d={path} pathLength={1} />
      <rect
        className={css.port}
        x={Math.round(start.x) - 4}
        y={Math.round(start.y) - 4}
        width={8}
        height={8}
      />
      <path
        className={css.plug}
        d="M-6 -7L5 0L-6 7z"
        transform={`translate(${end.x} ${end.y}) rotate(${WEDGE[side]})`}
      />
    </svg>
  );
}
/** What a menu hangs from: a short piece of the same wire. Turned the right way by what places it. */
export function Hook(props: ComponentProps<'svg'>) {
  return (
    <svg {...props} className={css.hook} width={12} height={10} viewBox="0 0 12 10" aria-hidden="true">
      <path d="M5 10V5h2v5zM1 7l5-7 5 7z" />
    </svg>
  );
}
