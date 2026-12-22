/**
 * One sky behind the opening, setup and home, so moving between them never cuts.
 * Rooms get the live picture with `useBackdrop()` and tell it what to do.
 */
import { createContext, type ReactNode, use, useMemo, useState } from 'react';
import { Replay } from '../features/opening/Replay';
import { type Field, FieldView, type TownProject } from '../field';
import css from './Backdrop.module.css';

interface BackdropContext {
  /** Null for the first moment, before the canvas exists. */
  field: Field | null;
  setProjects: (projects: TownProject[]) => void;
}
const Context = createContext<BackdropContext>({ field: null, setProjects: () => {} });
export const useBackdrop = (): BackdropContext => use(Context);

export function Backdrop({ showing, children }: { showing: boolean; children: ReactNode }) {
  const [field, setField] = useState<Field | null>(null);
  const [projects, setProjects] = useState<TownProject[]>([]);
  const value = useMemo(() => ({ field, setProjects }), [field]);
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
