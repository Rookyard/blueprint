import { useEffect, useLayoutEffect, useRef } from 'react';
import { useMotion } from '../app/motion';
import { useTheme } from '../styles/ThemeProvider';
import { Field, type FieldOptions, type Wipe } from './Field';
import type { TownProject } from './town';

interface Props extends Omit<FieldOptions, 'frame'> {
  projects?: TownProject[];
  wipe?: Wipe;
  /** Styles the box the picture fills. */
  className?: string;
  /** Gets the live picture, and null when it goes away. */
  onReady?: (field: Field | null) => void;
}

const none: TownProject[] = [];

/** The live sky for the current theme. Decoration only: anything it shows is also in text. */
export function FieldView({
  projects = none,
  wipe = 'print',
  className,
  onReady,
  dot,
  horizon,
  town,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const field = useRef<Field | null>(null);
  const { theme } = useTheme();
  const motion = useMotion();
  const calm = motion.calm || !motion.liveArt;

  const latest = useRef({ theme, projects, calm, onReady });
  latest.current = { theme, projects, calm, onReady };
  const shown = useRef(theme);

  // Before the browser paints, so a room is never seen without its sky.
  useLayoutEffect(() => {
    if (!canvas.current || !box.current) return;
    const now = latest.current;
    const made = new Field(canvas.current, { dot, horizon, town, calm: now.calm, frame: box.current });
    made.setProjects(now.projects);
    made.setSky(now.theme.sky);
    shown.current = now.theme;
    field.current = made;
    latest.current.onReady?.(made);
    made.start();
    return () => {
      field.current = null;
      latest.current.onReady?.(null);
      made.destroy();
    };
  }, [dot, horizon, town]);

  useEffect(() => {
    field.current?.setCalm(calm);
  }, [calm]);
  useEffect(() => {
    if (shown.current === theme) return;
    shown.current = theme;
    field.current?.setSky(theme.sky, { wipe, ms: 760 });
  }, [theme, wipe]);
  useEffect(() => {
    field.current?.setProjects(projects);
  }, [projects]);

  return (
    <div ref={box} className={className} aria-hidden="true" style={{ overflow: 'hidden' }}>
      <canvas ref={canvas} style={{ display: 'block' }} />
    </div>
  );
}
