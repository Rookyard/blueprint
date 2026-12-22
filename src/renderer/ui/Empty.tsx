import type { ReactNode } from 'react';
import css from './Empty.module.css';

/** What a screen shows when there's nothing in it yet: what will be here, and how to start. */
export function Empty({
  art,
  title,
  text,
  children,
}: {
  art?: string;
  title: string;
  text?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={css.empty}>
      {art && (
        <pre className={css.art} aria-hidden="true">
          {art}
        </pre>
      )}
      <h2>{title}</h2>
      {text && <p>{text}</p>}
      {children && <div className={css.actions}>{children}</div>}
    </div>
  );
}
