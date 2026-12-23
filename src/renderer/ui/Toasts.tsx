import { X } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { AppError, newId } from '../../shared';
import { Button, IconButton } from './Button';
import { rememberFocus } from './focus-back';
import { Picture } from './Picture';
import css from './Surface.module.css';

interface Toast {
  id: string;
  text: string;
  hint?: string;
  tone: 'plain' | 'problem';
  action?: { label: string; run: () => void };
  /** A message with the same key takes the place of the one before, without coming in again. */
  key?: string;
  /** How far something is, from 0 to 1. */
  progress?: number;
  /** Until the person answers or it's taken away, for things nobody should miss. */
  stays?: boolean;
  /** Watches for the moment it's no longer true, and takes it away then. */
  until?: (gone: () => void) => void;
}
const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }));
export function toast(text: string, options: Partial<Omit<Toast, 'id' | 'text'>> = {}) {
  const { toasts } = useToasts.getState();
  const old = options.key === undefined ? undefined : toasts.find((t) => t.key === options.key);
  const next: Toast = { id: old?.id ?? newId('t'), text, tone: 'plain', ...options };
  if (old) useToasts.setState({ toasts: toasts.map((t) => (t === old ? next : t)) });
  else useToasts.setState({ toasts: [...toasts.filter((t) => t.text !== text), next].slice(-3) });
  next.until?.(() => dismiss(next.id));
}
/** For a message that isn't true anymore, by its words or its key. */
export const takeToastAway = (which: string) =>
  useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.text !== which && t.key !== which) }));
/** Says what went wrong in the error's own words. */
export function toastError(error: unknown) {
  const known = error instanceof AppError;
  if (!known) console.error(error);
  toast(error instanceof Error ? error.message : 'Something went wrong.', {
    tone: 'problem',
    hint: known ? error.hint : undefined,
  });
}
const dismiss = (id: string) => useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  return (
    <div className={css.toasts} role="status" aria-live="polite" data-part="messages">
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} />
      ))}
    </div>
  );
}
function ToastCard({ toast: t }: { toast: Toast }) {
  // Someone who's reading it or on their way to its button gets all the time they need.
  const [held, setHeld] = useState(false);
  const back = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (t.stays || held) return;
    const timer = setTimeout(() => dismiss(t.id), t.tone === 'problem' || t.action ? 9000 : 4000);
    return () => clearTimeout(timer);
  }, [t, held]);
  useEffect(() => () => void setTimeout(() => back.current?.()), []);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only waits while someone is on it
    <div
      className={css.toast}
      data-tone={t.tone}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={(e) => {
        setHeld(true);
        if (!e.currentTarget.contains(e.relatedTarget)) back.current = rememberFocus(e.relatedTarget);
      }}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        setHeld(false);
        back.current = null;
      }}
    >
      {t.tone === 'problem' && <Picture name="broken" dot={2} />}
      <p>
        {t.text}
        {t.hint && <small>{t.hint}</small>}
        {t.progress !== undefined && (
          <progress className={css.progress} value={t.progress} max={1} aria-label={t.text} />
        )}
      </p>
      {t.action && (
        <Button
          onClick={() => {
            t.action?.run();
            dismiss(t.id);
          }}
        >
          {t.action.label}
        </Button>
      )}
      <IconButton icon={X} size="s" label="Dismiss" onClick={() => dismiss(t.id)} />
    </div>
  );
}
