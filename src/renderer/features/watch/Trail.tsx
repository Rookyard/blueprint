/** The last things the agent did. Pick one to look back at it. The agent keeps working. */
import { type KeyboardEvent, memo, useRef } from 'react';
import { baseName } from '../../../shared';
import { cx, When } from '../../ui';
import { About } from '../notes/public';
import type { Place } from './locate';
import { changedMarks } from './replay';
import { rowsOf, type Step } from './steps';
import css from './Watch.module.css';
import { listNames, sayDone, sayNow, sentence } from './words';

export const sayStep = (step: Step, place: Place | null | undefined) => {
  const about = { ...step, name: place?.name, isNew: place?.isNew };
  return step.status === 'running' || step.status === 'waiting' ? sayNow(about) : sayDone(about);
};

const sizes = new Map<string, { plus: number; minus: number }>();
/** Lines in and out, counted once per edit. */
export function sizeOf(step: Step): { plus: number; minus: number } | null {
  if (!step.edit) return null;
  const known = sizes.get(step.id);
  if (known) return known;
  const { before, after } = step.edit;
  const lines = (marks: ReturnType<typeof changedMarks>) =>
    marks.reduce((n, m) => n + m.range.end.line - m.range.start.line + 1, 0);
  const size = { plus: lines(changedMarks(before, after)), minus: lines(changedMarks(after, before ?? '')) };
  if (step.status === 'done') sizes.set(step.id, size);
  return size;
}

export const Trail = memo(function Trail({
  steps,
  places,
  current,
  live,
  color,
  onPick,
  onLive,
}: {
  /** Oldest first. The newest one is drawn on top. */
  steps: Step[];
  places: Record<string, Place | null>;
  /** The step on screen. Null means the live view. */
  current: string | null;
  /** What to call the live view, while there is one. */
  live?: string;
  color: string;
  onPick: (step: Step) => void;
  onLive: () => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const shown = rowsOf(steps, current).reverse();
  const idOf = (row: Step | Step[]) => (Array.isArray(row) ? row.at(-1)?.id : row.id) ?? '';
  if (shown.length === 0 && !live) return null;
  const move = (e: KeyboardEvent) => {
    const buttons = [...(list.current?.querySelectorAll('button') ?? [])];
    const at = buttons.indexOf(e.target as HTMLButtonElement);
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: buttons.length - 1 }[e.key];
    if (at === -1 || to === undefined || !buttons[to]) return;
    e.preventDefault();
    buttons[to].focus();
    buttons[to].click();
  };
  const tabbable = (id: string | null) =>
    current === id || (!current && !live && shown[0] && id === idOf(shown[0])) ? 0 : -1;
  return (
    <section className={css.trail} aria-label="What it did so far">
      <ol ref={list} onKeyDown={move}>
        {live && (
          <li>
            <button
              type="button"
              className={css.stop}
              aria-current={current === null}
              tabIndex={tabbable(null)}
              onClick={onLive}
            >
              <span className={css.pin} data-live="true" style={{ background: color, borderColor: color }} />
              <span className={css.stopText}>{live}</span>
              <span className={css.stopSide}>now</span>
            </button>
          </li>
        )}
        {shown.map((row) => {
          if (Array.isArray(row)) {
            const last = row.at(-1);
            if (!last) return null;
            const names = [...row].reverse().map((s) => (s.path ? baseName(s.path) : s.title));
            return (
              <li key={last.id}>
                <button
                  type="button"
                  className={css.stop}
                  tabIndex={tabbable(last.id)}
                  onClick={() => onPick(last)}
                >
                  <span className={css.pin} />
                  <span className={css.stopText}>
                    Looked at <span className="code">{listNames(names, 1)}</span>
                  </span>
                  <span className={css.stopSide}>
                    <When at={last.at} />
                  </span>
                </button>
              </li>
            );
          }
          const step = row;
          const place = places[step.id];
          const saying = sayStep(step, place);
          const size = sizeOf(step);
          const target = place?.symbolId ? { symbolId: place.symbolId } : step.path && { path: step.path };
          const button = (
            <button
              type="button"
              className={css.stop}
              aria-current={current === step.id}
              tabIndex={tabbable(step.id)}
              onClick={() => onPick(step)}
            >
              <span
                className={css.pin}
                data-edit={Boolean(step.edit)}
                style={step.edit ? { background: color, borderColor: color } : undefined}
              />
              <span className={css.stopText} title={sentence(saying)}>
                {saying.verb} <span className={cx(saying.what && 'code')}>{saying.what}</span>
                {saying.where && <span className={css.quietInline}> in {saying.where}</span>}
                {step.status === 'failed' && <span className={css.failed}> didn’t work</span>}
              </span>
              {size && (
                <span className={css.size}>
                  {size.plus > 0 && <span className={css.plus}>+{size.plus}</span>}
                  {size.minus > 0 && <span className={css.minus}>−{size.minus}</span>}
                </span>
              )}
              <span className={css.stopSide}>
                <When at={step.at} />
              </span>
            </button>
          );
          return (
            <li key={step.id}>
              {target ? (
                <About target={target} side="left">
                  {button}
                </About>
              ) : (
                button
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
});
