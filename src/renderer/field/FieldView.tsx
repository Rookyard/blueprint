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

  useEffect(() => {
    if (!canvas.current) return;
    const made = new Field(canvas.current, { dot, horizon, town });
    field.current = made;
    return () => {
      field.current = null;
      made.destroy();
    };
  }, [dot, horizon, town]);

  useEffect(() => {
    field.current?.setCalm(calm || !liveArt);
  }, [calm, liveArt]);
  useEffect(() => {
    field.current?.setSky(theme.sky, { wipe });
  }, [theme, wipe]);
  useEffect(() => {
    field.current?.setProjects(projects);
  }, [projects]);
  useEffect(() => {
    if (!field.current) return;
    ready.current?.(field.current);
    field.current.start();
  }, []);

  return <canvas ref={canvas} className={className} aria-hidden="true" />;
}
