import { ArrowSquareOut } from '@phosphor-icons/react';
import { type CSSProperties, lazy, Suspense, useLayoutEffect, useMemo, useRef } from 'react';
import type { ProjectPath, Range } from '../../../../shared';
import { baseName } from '../../../../shared';
import { useSettings } from '../../../state/settings';
import { cx, IconButton } from '../../../ui';
import css from './Code.module.css';
import { useFileText } from './file-text';
import { Row, type Tone } from './Row';
import { changedSpan, dropColumns, sharedIndent, useTokens } from './tokens';

export interface CodeBoxProps {
  path: ProjectPath;
  /** Show only these lines, with their real line numbers. */
  range?: Range;
  /** Use this text instead of the file, for example what an agent is typing. */
  text?: string;
  editable?: boolean;
  /** Lines to mark, for example the ones that just changed. */
  marks?: Array<{ range: Range; tone: Tone }>;
  /** Keep the last changed line in view while `text` grows. */
  follow?: boolean;
  /** Grow with the code instead of scrolling. */
  fit?: boolean;
  onJump?: () => void;
}

/** More lines than this go to a real editor, which only draws what's in view. */
const MANY = 700;
const LiveCode = lazy(() => import('./LiveCode'));

export function CodeBox(props: CodeBoxProps) {
  const { path, text: given, editable, onJump } = props;
  const entry = useFileText(given === undefined && !editable ? path : null);
  const text = given ?? (entry.state === 'here' ? entry.text : null);
  const settings = useSettings((s) => s.editor);
  const wanted = props.range ? props.range.end.line - props.range.start.line : null;
  const live = editable || (text !== null && (wanted ?? countLines(text)) > MANY && !props.fit);
  return (
    <figure
      className={css.box}
      aria-label={`Code in ${baseName(path)}`}
      data-fit={props.fit ?? false}
      style={{ '--code-line': settings.lineHeight, '--code-tab': settings.tabSize } as CSSProperties}
      onDoubleClick={onJump && !editable ? onJump : undefined}
    >
      {live ? (
        <Suspense fallback={null}>
          <LiveCode {...props} text={text ?? undefined} />
        </Suspense>
      ) : text === null ? (
        <p className={css.message}>
          {entry.state === 'missing' ? `${baseName(path)} can't be shown here.` : ' '}
        </p>
      ) : (
        <Lines {...props} text={text} />
      )}
      {onJump && (
        <IconButton
          icon={ArrowSquareOut}
          label="Open in the editor"
          size="s"
          className={css.jump}
          onClick={onJump}
        />
      )}
    </figure>
  );
}

function countLines(text: string): number {
  let count = 1;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) count++;
  return count;
}
const lineOf = (text: string, position: number) => countLines(text.slice(0, position));

function Lines({ path, text, range, marks = [], follow, fit }: CodeBoxProps & { text: string }) {
  const first = range ? range.start.line - 1 : 0;
  // A range that ends at column 0 stops before that line.
  const last = range
    ? range.end.line - (range.end.column === 0 && range.end.line > range.start.line ? 2 : 1)
    : undefined;
  const tokens = useTokens(path, text, first, last);
  const lines = useMemo(() => {
    const trailing = last === undefined && tokens.length > 1 && tokens.at(-1)?.length === 0;
    const shown = trailing ? tokens.slice(0, -1) : tokens;
    if (!range) return shown;
    const indent = sharedIndent(shown.map((line) => line.map((t) => t.text).join('')));
    return shown.map((line) => dropColumns(line, indent));
  }, [tokens, range, last]);

  const scroller = useRef<HTMLPreElement>(null);
  const before = useRef(text);
  const typing = useRef<number | null>(null);
  if (follow && before.current !== text) {
    const span = changedSpan(before.current, text);
    if (span) typing.current = lineOf(text, span.toB);
    before.current = text;
  }
  const at = follow ? typing.current : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new text may move the line being written
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || at === null || fit) return;
    const row = box.querySelector<HTMLElement>(`[data-line="${at}"]`);
    if (!row) return;
    const top = row.offsetTop - box.offsetTop;
    const low = box.scrollTop + box.clientHeight * 0.8;
    if (top + row.offsetHeight > low || top < box.scrollTop) box.scrollTop = top - box.clientHeight * 0.66;
  }, [at, text, fit]);

  const toneOf = (number: number): Tone | undefined =>
    marks.find((m) => m.range.start.line <= number && number <= m.range.end.line)?.tone;
  const digits = String(first + lines.length).length;
  return (
    <pre
      ref={scroller}
      className={cx(css.scroll, 'selectable')}
      style={{ '--digits': Math.max(2, digits) } as CSSProperties}
      {...(!fit && { tabIndex: 0, role: 'group', 'aria-label': `Lines of ${baseName(path)}` })}
    >
      <code>
        {lines.map((line, index) => {
          const number = first + index + 1;
          return (
            <Row
              key={number}
              line={line}
              number={number}
              tone={toneOf(number)}
              signs={marks.length > 0}
              caret={at === number}
            />
          );
        })}
      </code>
    </pre>
  );
}
