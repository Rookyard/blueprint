import type { CSSProperties, ReactNode } from 'react';
import { useSettings } from '../../state/settings';
import css from './Settings.module.css';

type Kind =
  'keyword' | 'string' | 'number' | 'comment' | 'function' | 'type' | 'property' | 'operator' | 'tag';
let count = 0;
const paint = (kind: Kind) => (text: string) => (
  <span key={count++} style={{ color: `var(--code-${kind})` }}>
    {text}
  </span>
);
const k = paint('keyword');
const s = paint('string');
const n = paint('number');
const c = paint('comment');
const f = paint('function');
const t = paint('type');
const p = paint('property');
const o = paint('operator');

const LINES: ReactNode[][] = [
  [c('// Longer for bigger cups, never over eight minutes')],
  [
    k('export function '),
    f('steepSeconds'),
    o('('),
    p('tea'),
    o(': '),
    t('Tea'),
    o(', '),
    p('cup'),
    o(' = '),
    n('240'),
    o(') {'),
  ],
  [
    '\t',
    k('if '),
    o('('),
    p('tea.kind'),
    o(' !== '),
    s("'green'"),
    o(' && '),
    p('cup'),
    o(' >= '),
    n('300'),
    o(') '),
    k('return '),
    f('extraForCup'),
    o('('),
    p('cup'),
    o(');'),
  ],
  [p('\t'), k('return '), p('tea.minutes'), o(' * '), n('60'), o(';')],
  [o('}')],
];

/** A few lines of code that follow the settings under them while they change. */
export function CodeSample() {
  const { fontSize, lineHeight, tabSize, wrap, ligatures, lineNumbers } = useSettings((s) => s.editor);
  const style = {
    fontSize,
    lineHeight,
    tabSize,
    fontFeatureSettings: ligatures ? "'dlig' 1" : "'dlig' 0",
  } satisfies CSSProperties;
  return (
    <div className={css.sample} style={style} aria-hidden="true">
      {LINES.map((line, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the lines never change places
        <div key={index} className="code" data-here={index === 2}>
          {lineNumbers && <span className={css.lineNumber}>{index + 1}</span>}
          <span className={wrap ? css.wrapped : css.long}>{line}</span>
        </div>
      ))}
    </div>
  );
}
