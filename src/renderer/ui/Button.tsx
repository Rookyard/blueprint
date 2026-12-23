import type { Icon } from '@phosphor-icons/react';
import type { ButtonHTMLAttributes, Ref } from 'react';
import css from './Button.module.css';
import { cx } from './cx';
import { ariaKeys } from './key-names';
import { Tooltip } from './Tooltip';

type Native = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title'>;

interface ButtonProps extends Native {
  /** `primary`: the one thing to do here. `plain`: everything else. `quiet`: no box until hover. */
  look?: 'primary' | 'plain' | 'quiet' | 'danger';
  size?: 'm' | 'l';
  icon?: Icon;
  ref?: Ref<HTMLButtonElement>;
}
export function Button({
  look = 'plain',
  size = 'm',
  icon: Glyph,
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button type="button" {...rest} className={cx(css.button, css[look], css[size], className)}>
      {Glyph && <Glyph size={size === 'l' ? 18 : 15} aria-hidden="true" />}
      {children}
    </button>
  );
}

interface IconButtonProps extends Native {
  icon: Icon;
  /** Read aloud and shown on hover, so there's never an unexplained icon. */
  label: string;
  keys?: string;
  pressed?: boolean;
  /** On the window's frame instead of on a panel. */
  onFrame?: boolean;
  size?: 's' | 'm' | 'l';
  tooltipSide?: 'top' | 'bottom' | 'left' | 'right';
  ref?: Ref<HTMLButtonElement>;
}
export function IconButton({
  icon: Glyph,
  label,
  keys,
  pressed,
  onFrame,
  size = 'm',
  tooltipSide,
  className,
  ...rest
}: IconButtonProps) {
  return (
    <Tooltip text={label} keys={keys} side={tooltipSide}>
      <button
        type="button"
        aria-keyshortcuts={keys && ariaKeys(keys)}
        {...rest}
        aria-label={label}
        aria-pressed={pressed}
        className={cx(css.icon, onFrame && css.onFrame, css[`icon-${size}`], className)}
      >
        <Glyph
          size={size === 's' ? 14 : size === 'l' ? 20 : 16}
          weight={pressed ? 'fill' : 'regular'}
          aria-hidden="true"
        />
      </button>
    </Tooltip>
  );
}
