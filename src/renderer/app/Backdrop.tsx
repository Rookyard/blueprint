/**
 * One sky behind the opening, setup and home, so moving between them never cuts.
 * Rooms get the live picture with `useBackdrop()` and tell it what to do.
 */
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { Replay } from '../features/opening/Replay';
import { type Field, FieldView, type TownProject } from '../field';
import css from './Backdrop.module.css';

interface BackdropContext {
  /** Null for the first moment, before the canvas exists. */
  field: Field | null;
  setProjects: (projects: TownProject[]) => void;
  /** Words stand in this element. Answers how to take that back. */
  keepClear: (element: Element) => () => void;
}
const Context = createContext<BackdropContext>({
  field: null,
  setProjects: () => {},
  keepClear: () => () => {},
});
export const useBackdrop = (): BackdropContext => use(Context);

/** No stars between the words in this element, and no clouds behind them. A new `key` measures again. */
export function useClearSky(ref: RefObject<Element | null>, key?: unknown) {
  const { keepClear } = useBackdrop();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new key can mean another element or place
  useLayoutEffect(() => (ref.current ? keepClear(ref.current) : undefined), [ref, keepClear, key]);
}

/** Tells the sky where the words are, whenever they come, go or change size. */
function useWords(field: Field | null): BackdropContext['keepClear'] {
  const [words] = useState(() => new Set<Element>());
  const [watch] = useState(() => {
    let field: Field | null = null;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const areas = [...words].map((element) => {
          const box = element.getBoundingClientRect();
          const from = field?.pointFrom(box.left, box.top) ?? { x: 0, y: 0 };
          const to = field?.pointFrom(box.right, box.bottom) ?? { x: 0, y: 0 };
          return { ...from, width: to.x - from.x, height: to.y - from.y };
        });
        field?.keepClear(areas.filter((area) => area.width > 0 && area.height > 0));
      });
    };
    return {
      measure,
      use: (next: Field | null) => {
        field = next;
        measure();
      },
    };
  });
  const [sizes] = useState(() =>
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(watch.measure),
  );
  useEffect(() => watch.use(field), [watch, field]);
  useEffect(() => {
    window.addEventListener('resize', watch.measure);
    return () => window.removeEventListener('resize', watch.measure);
  }, [watch]);
  return useMemo(
    () => (element: Element) => {
      words.add(element);
      sizes?.observe(element);
      watch.measure();
      return () => {
        words.delete(element);
        sizes?.unobserve(element);
        watch.measure();
      };
    },
    [words, sizes, watch],
  );
}

const NOT_SKY = 'button, a, input, textarea, select, label, dialog, [role], [data-opening]';

export function Backdrop({ showing, children }: { showing: boolean; children: ReactNode }) {
  const [field, setField] = useState<Field | null>(null);
  const [projects, setProjects] = useState<TownProject[]>([]);
  const keepClear = useWords(field);
  const value = useMemo(() => ({ field, setProjects, keepClear }), [field, keepClear]);

  // A click on the open sky sends a ring of dots outwards.
  useEffect(() => {
    if (!showing || !field) return;
    const press = (event: PointerEvent) => {
      const on = event.target instanceof Element ? event.target : null;
      if (event.button !== 0 || on?.closest(NOT_SKY)) return;
      const { x, y } = field.pointFrom(event.clientX, event.clientY);
      field.ripple(x, y);
    };
    window.addEventListener('pointerdown', press);
    return () => window.removeEventListener('pointerdown', press);
  }, [showing, field]);

  // For scripts/look.mjs, which stops the clock to take pictures of exact moments.
  if (import.meta.env.DEV && typeof window !== 'undefined') Object.assign(window, { blueprintField: field });
  return (
    <Context value={value}>
      {showing && <FieldView className={css.sky} projects={projects} wipe="spread" onReady={setField} />}
      {children}
      <Replay />
    </Context>
  );
}
