import { useEffect, useRef } from 'react';
import { useMotion } from '../app/motion';
import { useTheme } from '../styles/ThemeProvider';
import { Field, type FieldOptions, type Wipe } from './Field';
import type { TownProject } from './town';

interface Props extends FieldOptions {
  projects?: TownProject[];
  wipe?: Wipe;
  className?: string;
  onReady?: (field: Field) => void;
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
  const canvas = useRef<HTMLCanvasElement>(null);
  const field = useRef<Field | null>(null);
  const ready = useRef(onReady);
  const { theme } = useTheme();
  const { calm, liveArt } = useMotion();

  const latest = useRef({ theme, projects, calm: calm || !liveArt });
  latest.current = { theme, projects, calm: calm || !liveArt };

  useEffect(() => {
    if (!canvas.current) return;
    const made = new Field(canvas.current, { dot, horizon, town });
    const now = latest.current;
    made.setCalm(now.calm);
    made.setProjects(now.projects);
    made.setSky(now.theme.sky);
    field.current = made;
    ready.current?.(made);
    made.start();
    return () => {
      field.current = null;
      made.destroy();
    };
  }, [dot, horizon, town]);

  useEffect(() => {
    field.current?.setCalm(calm || !liveArt);
  }, [calm, liveArt]);
  const shown = useRef(theme);
  useEffect(() => {
    if (shown.current === theme) return;
    shown.current = theme;
    field.current?.setSky(theme.sky, { wipe });
  }, [theme, wipe]);
  useEffect(() => {
    field.current?.setProjects(projects);
  }, [projects]);

  return <canvas ref={canvas} className={className} aria-hidden="true" />;
}
