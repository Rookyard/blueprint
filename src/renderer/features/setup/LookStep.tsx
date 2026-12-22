import { type KeyboardEvent, useRef } from 'react';
import { useClearSky } from '../../app/Backdrop';
import { useMotion } from '../../app/motion';
import { changeSettings } from '../../state/settings';
import { Button, Switch, toastError } from '../../ui';
import { ThemePicker } from '../settings/public';
import css from './Setup.module.css';

const systemWantsCalm = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function LookStep({ onContinue }: { onContinue: () => void }) {
  const { calm } = useMotion();
  const picker = useRef<HTMLDivElement>(null);
  useClearSky(picker);
  const setCalm = (next: boolean) =>
    changeSettings({
      appearance: { motion: next ? 'calm' : systemWantsCalm() ? 'full' : 'system' },
    }).catch(toastError);
  /** Arrows choose, so Enter is free to go on. */
  const onKeyDown = (e: KeyboardEvent) => {
    const onChoice = e.target instanceof Element && e.target.getAttribute('role') === 'radio';
    if (e.key === 'Enter' && !e.repeat && onChoice) onContinue();
  };
  return (
    <div className={css.body}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut on top of the Continue button */}
      <div ref={picker} className={css.picker} onKeyDown={onKeyDown}>
        <ThemePicker size="large" />
      </div>
      <div className={css.actions}>
        <div className={css.buttons}>
          <Button look="primary" size="l" onClick={onContinue}>
            Continue
          </Button>
          <div className={css.calm}>
            <Switch checked={calm} onChange={setCalm} label="Calm motion" />
            <span aria-hidden="true">Calm motion: things appear without moving</span>
          </div>
        </div>
      </div>
    </div>
  );
}
