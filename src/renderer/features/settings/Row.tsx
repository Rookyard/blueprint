import { createContext, type ReactNode, use } from 'react';
import type { SettingsPatch } from '../../../shared';
import { changeSettings } from '../../state/settings';
import { Choice, cx, Select, Slider, Switch, toastError } from '../../ui';
import css from './Settings.module.css';

/** What the person is searching for, as separate words. Empty shows everything. */
export const SearchWords = createContext<string[]>([]);
export const matches = (text: string, words: string[]) => {
  const low = text.toLowerCase();
  return words.every((word) => low.includes(word));
};

export const save = (patch: SettingsPatch) => void changeSettings(patch).catch(toastError);

interface RowProps {
  label: string;
  help?: ReactNode;
  /** Other words people may search for. */
  keywords?: string;
  /** The control goes under the words, over the whole width. */
  wide?: boolean;
  children?: ReactNode;
}
export function Row({ label, help, keywords = '', wide, children }: RowProps) {
  const words = use(SearchWords);
  if (!matches(`${label} ${typeof help === 'string' ? help : ''} ${keywords}`, words)) return null;
  return (
    <div className={cx(css.row, wide && css.wide)} data-row="">
      <div className={css.about}>
        <p className={css.label}>{label}</p>
        {help && <p className={css.help}>{help}</p>}
      </div>
      {children && <div className={css.control}>{children}</div>}
    </div>
  );
}

type Shared = Omit<RowProps, 'children'>;
export function SwitchRow({
  value,
  onChange,
  ...row
}: Shared & { value: boolean; onChange: (value: boolean) => void }) {
  return (
    <Row {...row}>
      <Switch label={row.label} checked={value} onChange={onChange} />
    </Row>
  );
}
export function ChoiceRow<T extends string>({
  value,
  options,
  onChange,
  ...row
}: Shared & { value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return (
    <Row {...row}>
      <Choice label={row.label} value={value} options={options} onChange={onChange} />
    </Row>
  );
}
/** A list of numbers to choose from. A number set some other way is offered too, so it never looks empty. */
export function NumberRow({
  value,
  options,
  say,
  onChange,
  ...row
}: Shared & {
  value: number;
  options: number[];
  say: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const all = options.includes(value) ? options : [...options, value].sort((a, b) => a - b);
  return (
    <Row {...row}>
      <Select
        label={row.label}
        value={String(value)}
        options={all.map((n) => ({ value: String(n), label: say(n) }))}
        onChange={(next) => onChange(Number(next))}
      />
    </Row>
  );
}
export function SliderRow({
  value,
  min,
  max,
  step,
  format,
  onChange,
  ...row
}: Shared & {
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <Row {...row}>
      <Slider
        label={row.label}
        value={value}
        min={min}
        max={max}
        step={step}
        format={format}
        onChange={onChange}
      />
    </Row>
  );
}
