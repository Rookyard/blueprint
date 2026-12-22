import { X } from '@phosphor-icons/react';
import { useEffect } from 'react';
import { create } from 'zustand';
import { AppError, newId } from '../../shared';
import { Button, IconButton } from './Button';
import css from './Surface.module.css';

interface Toast {
  id: string;
  text: string;
  hint?: string;
  tone: 'plain' | 'problem';
  action?: { label: string; run: () => void };
  /** Until the person answers or it's taken away, for things nobody should miss. */
  stays?: boolean;
  /** Watches for the moment it's no longer true, and takes it away then. */
  until?: (gone: () => void) => void;
}
const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }));
export function toast(text: string, options: Partial<Omit<Toast, 'id' | 'text'>> = {}) {
  const next: Toast = { id: newId('t'), text, tone: 'plain', ...options };
  useToasts.setState((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text), next].slice(-3) }));
  next.until?.(() => dismiss(next.id));
}
/** For a message that isn't true anymore. */
export const takeToastAway = (text: string) =>
  useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.text !== text) }));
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
    <div className={css.toasts} role="status">
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} />
      ))}
    </div>
  );
}
function ToastCard({ toast: t }: { toast: Toast }) {
  useEffect(() => {
    if (t.stays) return;
    const timer = setTimeout(() => dismiss(t.id), t.tone === 'problem' || t.action ? 9000 : 4000);
    return () => clearTimeout(timer);
  }, [t]);
  return (
    <div className={css.toast} data-tone={t.tone}>
      <p>
        {t.text}
        {t.hint && <small>{t.hint}</small>}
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
