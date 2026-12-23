import { CaretDown, Check } from '@phosphor-icons/react';
import { Select as BaseSelect, Slider as BaseSlider, Switch as BaseSwitch, ToggleGroup } from 'radix-ui';
import { type InputHTMLAttributes, type ReactNode, type Ref, useId } from 'react';
import { cx } from './cx';
import css from './Fields.module.css';
import surface from './Surface.module.css';
import { Hook } from './Wire';

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label: string;
  /** Keep the label for screen readers only. */
  quietLabel?: boolean;
  problem?: string;
  help?: ReactNode;
  code?: boolean;
  ref?: Ref<HTMLInputElement>;
}
export function TextField({ label, quietLabel, problem, help, code, className, ...rest }: TextFieldProps) {
  const id = useId();
  const about = problem || help ? `${id}-about` : undefined;
  return (
    <div className={cx(css.field, className)}>
      <label htmlFor={id} className={quietLabel ? 'visually-hidden' : css.label}>
        {label}
      </label>
      <input
        id={id}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={Boolean(problem)}
        aria-describedby={about}
        {...rest}
        className={cx(css.input, code && 'code')}
      />
      {about && (
        <p id={about} className={problem ? css.problem : css.help}>
          {problem ?? help}
        </p>
      )}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <BaseSwitch.Root className={css.switch} checked={checked} onCheckedChange={onChange} aria-label={label}>
      <BaseSwitch.Thumb className={css.thumb} />
    </BaseSwitch.Root>
  );
}

/** Two to five choices that fit in a row. More than that is a Select. */
export function Choice<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: ReactNode }>;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      className={css.choice}
      value={value}
      aria-label={label}
      onValueChange={(next) => next && onChange(next as T)}
    >
      {options.map((o) => (
        <ToggleGroup.Item key={o.value} value={o.value} className={css.choiceItem}>
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  placeholder,
}: {
  value: T | undefined;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  label: string;
  placeholder?: string;
}) {
  return (
    <BaseSelect.Root value={value} onValueChange={(next) => onChange(next as T)}>
      <BaseSelect.Trigger className={css.select} aria-label={label}>
        <BaseSelect.Value placeholder={placeholder} />
        <BaseSelect.Icon className={css.selectIcon}>
          <CaretDown size={12} aria-hidden="true" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Content className={surface.menu} position="popper" sideOffset={1} collisionPadding={8}>
          <BaseSelect.Viewport className={surface.inMenu}>
            {options.map((o) => (
              <BaseSelect.Item key={o.value} value={o.value} className={surface.item}>
                <BaseSelect.ItemText>{o.label}</BaseSelect.ItemText>
                <BaseSelect.ItemIndicator>
                  <Check size={13} aria-hidden="true" />
                </BaseSelect.ItemIndicator>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Viewport>
          <BaseSelect.Arrow asChild>
            <Hook />
          </BaseSelect.Arrow>
        </BaseSelect.Content>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  format = String,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  label: string;
  format?: (value: number) => string;
}) {
  return (
    <div className={css.sliderRow}>
      <BaseSlider.Root
        className={css.slider}
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([next]) => next !== undefined && onChange(next)}
      >
        <BaseSlider.Track className={css.track}>
          <BaseSlider.Range className={css.fill} />
        </BaseSlider.Track>
        <BaseSlider.Thumb className={css.knob} aria-label={label} aria-valuetext={format(value)} />
      </BaseSlider.Root>
      <output>{format(value)}</output>
    </div>
  );
}
