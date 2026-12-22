/** Three boxes joined by a wire, planted in the ground of the picture. They hold the answers so far. */
import { Check } from '@phosphor-icons/react';
import css from './Progress.module.css';
import { type Answers, answer, type Place, STEP_LABELS, STEPS, type Step, WITHOUT } from './steps';
import { DOT, runPath, type WirePath, wirePath } from './wire';

interface Props {
  place: Place;
  /** The furthest question seen so far. */
  reached: number;
  answers: Answers;
  onGo: (step: Step) => void;
}
export function Progress({ place, reached, answers, onGo }: Props) {
  const at = place === 'done' ? STEPS.length : STEPS.indexOf(place);
  return (
    <nav className={css.progress} aria-label="Setup steps">
      <ol>
        {STEPS.map((step, index) => {
          const state = index < at ? 'past' : index === at ? 'now' : 'ahead';
          const value =
            index > reached ? null : (answer(step, answers) ?? (state === 'past' ? WITHOUT[step] : null));
          return (
            <li key={step}>
              <button
                type="button"
                className={css.box}
                data-state={state}
                aria-current={state === 'now' ? 'step' : undefined}
                onClick={() => onGo(step)}
              >
                <span className={css.plate}>
                  <span className={css.head}>
                    {STEP_LABELS[step]}
                    {state === 'past' && <Check size={11} weight="bold" aria-hidden="true" />}
                  </span>
                  <span className={css.body}>
                    {value}
                    {state === 'now' && !value && <span className={css.cursor} aria-hidden="true" />}
                  </span>
                </span>
              </button>
              <Wire path={index === STEPS.length - 1 ? onwards : between} on={state === 'past'} />
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

const between = wirePath();
/** Long enough for a very wide screen. The window cuts it off. */
const onwards = runPath(40);

/** Dotted until the box before it has its answer, then drawn in. Decoration: the boxes say it in words. */
function Wire({ path, on }: { path: WirePath; on: boolean }) {
  return (
    <svg
      className={css.wire}
      data-on={on}
      data-onwards={path === onwards}
      width={path.width}
      height={9 * DOT}
      aria-hidden="true"
    >
      <path d={path.dotted} />
      <path d={path.full} className={css.drawn} />
    </svg>
  );
}
