/**
 * One sky behind the opening, setup and home, so moving between them never cuts.
 * Rooms get the live picture with `useBackdrop()` and tell it what to do.
 */
import { createContext, type ReactNode, use, useEffect, useMemo, useState } from 'react';
import { Replay, useReplay } from '../features/opening/Replay';
import { type Field, FieldView, type TownProject } from '../field';
import { useTheme } from '../styles/ThemeProvider';
import css from './Backdrop.module.css';
import { colorTitleBar } from './title-bar';

interface BackdropContext {
  /** Null for the first moment, before the canvas exists. */
  field: Field | null;
  setProjects: (projects: TownProject[]) => void;
}
const Context = createContext<BackdropContext>({ field: null, setProjects: () => {} });
export const useBackdrop = (): BackdropContext => use(Context);

const NOT_SKY = 'button, a, input, textarea, select, label, dialog, [role], [data-opening]';

export function Backdrop({ showing, children }: { showing: boolean; children: ReactNode }) {
  const [field, setField] = useState<Field | null>(null);
  const [projects, setProjects] = useState<TownProject[]>([]);
  const value = useMemo(() => ({ field, setProjects }), [field]);

  // The theme colors the title bar for the IDE. Outside, it belongs to the sky.
  const { theme } = useTheme();
  const replaying = useReplay((s) => s.playing);
  useEffect(() => {
    if (replaying) return;
    const timer = setTimeout(() => colorTitleBar(showing ? 'sky' : 'frame', theme));
    return () => clearTimeout(timer);
  }, [showing, theme, replaying]);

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
