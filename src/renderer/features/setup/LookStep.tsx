import { useMotion } from '../../app/motion';
import { changeSettings } from '../../state/settings';
import { Button, Switch, toastError } from '../../ui';
import { ThemePicker } from '../settings/public';
import css from './Setup.module.css';

const systemWantsCalm = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function LookStep({ onContinue }: { onContinue: () => void }) {
  const { calm } = useMotion();
  const setCalm = (next: boolean) =>
    changeSettings({
      appearance: { motion: next ? 'calm' : systemWantsCalm() ? 'full' : 'system' },
    }).catch(toastError);
  return (
    <div className={css.body}>
      <p className={css.caption}>
        <span>It follows the time of day, unless you choose one that stays.</span>
      </p>
      <div className={css.picker}>
        <ThemePicker size="large" />
      </div>
      <div className={css.calm}>
        <Switch checked={calm} onChange={setCalm} label="Calm motion" />
        <span aria-hidden="true">Calm motion: things appear without moving</span>
      </div>
      <div className={css.actions}>
        <div className={css.buttons}>
          <Button look="primary" size="l" onClick={onContinue}>
            Continue
          </Button>
        </div>
      </div>
    </div>
  );
}
