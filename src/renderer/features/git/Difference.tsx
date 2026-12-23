/** What changed in one file, in pieces. Whole pieces and single lines can go in the commit or be thrown away. */
import {
  ArrowSquareOut,
  CaretLeft,
  CheckSquare,
  ClockCounterClockwise,
  DotsThree,
  MinusSquare,
  Trash,
} from '@phosphor-icons/react';
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { GitChange, GitPiece, ProjectPath } from '../../../shared';
import { baseName, folderOf } from '../../../shared';
import { useSettings } from '../../state/settings';
import { Button, cx, Empty, IconButton, Menu, type MenuItem, Working } from '../../ui';
import { goTo } from '../../workspace/store';
import { kindColor } from '../blueprint/public';
import { CodePieces, markInside, planDiff, type TokenLine, useTokens } from '../editor/public';
import { fileIcon } from '../files/public';
import { About } from '../notes/public';
import { showChangesTo } from '../timeline/public';
import { choose, choosePart, drop, dropPart, unchoose } from './actions';
import css from './Difference.module.css';
import { lineKey, pickedIn, sayLines, touchOf } from './pieces';
import { type Touch, useReading } from './readings';
import { isSide, type Source, setFilter, showPage, useGitView } from './store';
import { many } from './words';

/** Lines drawn before asking. A change longer than this is something to skim. */
const PAGE = 900;

export function Difference({
  source,
  path,
  from,
  mark,
  onBack,
  children,
}: {
  source: Source;
  path: ProjectPath;
  /** Where it was before it moved. */
  from?: ProjectPath;
  mark?: string;
  /** Set when the list isn't next to it. */
  onBack?: () => void;
  /** Between the name of the file and its lines. */
  children?: ReactNode;
}) {
  const reading = useReading(source, path);
  const Glyph = fileIcon(path);
  const side = isSide(source) ? source : null;
  const change = reading?.change;
  const lines = change?.pieces.flatMap((p) => p.lines) ?? [];
  const plus = lines.filter((l) => l.kind === 'added').length;
  const minus = lines.filter((l) => l.kind === 'removed').length;
  const menu = (): MenuItem[] => [
    { label: 'Open the file', icon: ArrowSquareOut, run: () => goTo({ path }) },
    {
      label: 'Every commit that changed it',
      icon: ClockCounterClockwise,
      run: () => {
        setFilter({ path, text: undefined, of: undefined });
        showPage('history');
      },
    },
    {
      label: 'Its changes on the timeline',
      icon: ClockCounterClockwise,
      run: () => showChangesTo({ path }),
    },
  ];
  return (
    <section className={css.difference} aria-label={`Changes in ${baseName(path)}`}>
      <header className={css.bar}>
        {onBack && <IconButton icon={CaretLeft} label="Back to the list" onClick={onBack} />}
        <About target={{ path }}>
          <h2 className={css.name}>
            <Glyph size={16} aria-hidden="true" />
            <span>{baseName(path)}</span>
            <small title={path}>{from ? `was ${from}` : folderOf(path)}</small>
          </h2>
        </About>
        <p className={css.counts}>
          {mark && <span>{mark}</span>}
          {plus > 0 && <ins>+{plus}</ins>}
          {minus > 0 && <del>−{minus}</del>}
        </p>
        {side === 'open' && (
          <>
            <Button icon={CheckSquare} onClick={() => void choose([path])}>
              Add file
            </Button>
            <IconButton
              icon={Trash}
              label="Throw away the changes to this file"
              onClick={() => void drop([path])}
            />
          </>
        )}
        {side === 'chosen' && (
          <Button icon={MinusSquare} onClick={() => void unchoose([path])}>
            Take file out
          </Button>
        )}
        <Menu items={menu} align="end">
          <button type="button" className={css.dots} aria-label={`More for ${baseName(path)}`}>
            <DotsThree size={18} weight="bold" aria-hidden="true" />
          </button>
        </Menu>
      </header>
      {children}
      {!reading ? (
        <div className={css.note}>
          <Slow label="Reading what changed" />
        </div>
      ) : !change ? (
        <Empty title="This change can't be shown" text={reading.problem} />
      ) : (
        <Body
          key={`${source}:${path}`}
          source={source}
          change={change}
          touches={reading.touches}
          from={from}
        />
      )}
    </section>
  );
}
/** Most things are here before this would show. */
export function Slow({ label }: { label: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 250);
    return () => clearTimeout(timer);
  }, []);
  return slow ? <Working kind="read" label={label} /> : null;
}

function Body({
  source,
  change,
  touches,
  from,
}: {
  source: Source;
  change: GitChange;
  touches: Touch[];
  from?: ProjectPath;
}) {
  const { path, pieces } = change;
  const settings = useSettings((s) => s.editor);
  const side = isSide(source) ? source : null;
  // A file that's all new or gone goes in whole: there's nothing to leave the rest of it in.
  const whole = change.before === null || change.after === null;
  const mayPick = side !== null && !whole;
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  const scroller = useRef<HTMLDivElement>(null);
  const left = useTokens(path, change.before ?? '');
  const right = useTokens(path, change.after ?? '');
  const words = useMemo(() => {
    const plan = planDiff(change.before ?? null, change.after ?? null, false);
    const was = new Map<number, Array<[number, number]>>();
    const now = new Map<number, Array<[number, number]>>();
    for (const row of plan.rows) {
      if (row.kind === 'removed') was.set(row.a, row.words);
      if (row.kind === 'added') now.set(row.b, row.words);
    }
    return { was, now };
  }, [change.before, change.after]);

  // Lines that went somewhere else aren't picked anymore.
  useEffect(() => {
    setPicked((old) => {
      const there = new Set(pieces.flatMap((p) => p.lines.map((_, i) => lineKey(p.id, i))));
      const next = [...old].filter((key) => there.has(key));
      return next.length === old.size ? old : new Set(next);
    });
  }, [pieces]);

  const symbol = useGitView((s) => s.symbol);
  const asked = useGitView((s) => s.asked);
  // biome-ignore lint/correctness/useExhaustiveDependencies: asking for the same place twice works
  useEffect(() => {
    if (!symbol) return;
    const index = pieces.findIndex((p) => touches.some((t) => t.id === symbol && isAbout(p, t)));
    const element = scroller.current?.querySelectorAll('[data-piece]')[index];
    element?.scrollIntoView?.({ block: 'start' });
  }, [symbol, asked, touches]);

  const line = useCallback(
    (row: GitPiece['lines'][number]): TokenLine => {
      const plain = [{ text: row.text, look: '' }];
      if (row.kind === 'removed') {
        const tokens = left[(row.old ?? 0) - 1];
        return tokens ? markInside(tokens, words.was.get(row.old ?? 0) ?? [], css.changed ?? '') : plain;
      }
      const tokens = right[(row.new ?? 0) - 1];
      return tokens ? markInside(tokens, words.now.get(row.new ?? 0) ?? [], css.changed ?? '') : plain;
    },
    [left, right, words],
  );

  // Dragging down the edge picks or drops every line it passes.
  const drag = useRef<{ on: boolean; from: string } | null>(null);
  const last = useRef<string | null>(null);
  const set = useCallback((keys: string[], on: boolean) => {
    setPicked((old) => {
      const next = new Set(old);
      for (const key of keys) on ? next.add(key) : next.delete(key);
      return next;
    });
  }, []);
  const allKeys = () => [...(scroller.current?.querySelectorAll<HTMLElement>('[data-line]') ?? [])];
  const lineAt = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>('[data-line]') : null;
  const onPointerDown = (e: PointerEvent) => {
    const row = lineAt(e.target);
    if (!mayPick || !row || e.button !== 0 || !(e.target as Element).closest('[data-edge]')) return;
    e.preventDefault();
    const key = row.dataset.line!;
    const on = !picked.has(key);
    if (e.shiftKey && last.current) {
      const keys = allKeys().map((el) => el.dataset.line!);
      const [a, b] = [keys.indexOf(last.current), keys.indexOf(key)].sort((x, y) => x - y);
      set(keys.slice(a, b! + 1), true);
    } else set([key], on);
    last.current = key;
    drag.current = { on, from: key };
    row.querySelector<HTMLElement>('[role=checkbox]')?.focus({ preventScroll: true });
  };
  const onPointerOver = (e: PointerEvent) => {
    const row = lineAt(e.target);
    if (drag.current && row && e.buttons & 1) set([row.dataset.line!], drag.current.on);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const row = lineAt(e.target);
    if (!row || !(e.target as Element).matches('[role=checkbox]')) return;
    const rows = allKeys();
    const at = rows.indexOf(row);
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step !== undefined) {
      e.preventDefault();
      const next = rows[at + step];
      next?.querySelector<HTMLElement>('[role=checkbox]')?.focus();
      if (e.shiftKey && next) set([row.dataset.line!, next.dataset.line!], true);
    } else if (e.key === ' ') {
      e.preventDefault();
      set([row.dataset.line!], !picked.has(row.dataset.line!));
      last.current = row.dataset.line!;
    } else if (e.key === 'Enter' && side) {
      e.preventDefault();
      const piece = pieces.find((p) => row.dataset.line!.startsWith(`${p.id} `));
      if (piece) take(piece);
    }
  };
  const partOf = (piece: GitPiece) => {
    const lines = pickedIn(piece, picked);
    return lines.length > 0 ? { piece: piece.id, lines } : { piece: piece.id };
  };
  const take = (piece: GitPiece) => side && void choosePart(path, side, [partOf(piece)]);

  if (change.binary) {
    return <p className={css.note}>This file isn't text, so there are no lines to show.</p>;
  }
  if (change.huge) {
    return (
      <p className={css.note}>
        This change is too big to show in lines. The whole file can still go in the commit.
      </p>
    );
  }
  if (pieces.length === 0) {
    return (
      <p className={css.note}>
        {from
          ? `Moved from ${from}. Nothing inside changed.`
          : change.before === null
            ? 'A new, empty file.'
            : 'No line is different. Only its line endings or its kind changed.'}
      </p>
    );
  }
  const digits = String(Math.max(left.length, right.length)).length;
  const style = {
    '--digits': Math.max(2, digits),
    '--code-line': settings.lineHeight,
    '--code-tab': settings.tabSize,
  } as CSSProperties;
  let room = limit;
  const hidden = pieces.reduce((sum, p) => sum + p.lines.length, 0) - limit;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the lines inside are the controls
    <div
      ref={scroller}
      className={css.scroller}
      tabIndex={mayPick || pieces.length === 0 ? undefined : 0}
      style={style}
      data-wrap={settings.wrap}
      onPointerDown={onPointerDown}
      onPointerOver={onPointerOver}
      onPointerUp={() => {
        drag.current = null;
      }}
      onKeyDown={onKeyDown}
    >
      {pieces.map((piece, index) => {
        if (room <= 0) return null;
        const shown = Math.min(room, piece.lines.length);
        room -= shown;
        return (
          <Piece
            key={piece.id}
            piece={piece}
            shown={shown}
            first={index === 0}
            touch={touchOf(piece, touches)}
            line={line}
            picked={picked}
            mayPick={mayPick}
            two={!whole}
            tools={
              side && !whole ? (
                <Tools
                  side={side}
                  count={pickedIn(piece, picked).length}
                  onTake={() => take(piece)}
                  onDrop={() => void dropPart(path, partOf(piece))}
                />
              ) : null
            }
          />
        );
      })}
      {hidden > 0 && (
        <Button className={css.more} onClick={() => setLimit((n) => n + PAGE)}>
          Show {many(Math.min(PAGE, hidden), 'more line', 'more lines')}
        </Button>
      )}
    </div>
  );
}
const isAbout = (piece: GitPiece, touch: Touch) => touchOf(piece, [touch]) !== undefined;

function Tools({
  side,
  count,
  onTake,
  onDrop,
}: {
  side: 'open' | 'chosen';
  count: number;
  onTake: () => void;
  onDrop: () => void;
}) {
  const what = count > 0 ? many(count, 'line') : 'piece';
  return (
    <span className={css.tools}>
      <button type="button" className={css.tool} data-main="true" onClick={onTake}>
        {side === 'open' ? `Add ${what}` : `Take ${what} out`}
      </button>
      {side === 'open' && (
        <button type="button" className={css.tool} onClick={onDrop}>
          Throw {count > 0 ? what : 'it'} away
        </button>
      )}
    </span>
  );
}

const SIGN = { added: '+', removed: '−', same: '' } as const;
const Piece = memo(function Piece({
  piece,
  shown,
  first,
  touch,
  line,
  picked,
  mayPick,
  two,
  tools,
}: {
  piece: GitPiece;
  shown: number;
  first: boolean;
  touch: Touch | undefined;
  line: (row: GitPiece['lines'][number]) => TokenLine;
  picked: ReadonlySet<string>;
  mayPick: boolean;
  /** Both sides exist, so there are two columns of numbers. */
  two: boolean;
  tools: ReactNode;
}) {
  const start = piece.lines.findIndex((l) => l.kind !== 'same');
  const name = touch?.name ?? piece.inside;
  return (
    <section
      className={css.piece}
      data-piece={piece.id}
      aria-label={`${name ? `${name}, ` : ''}${sayLines(piece)}`}
    >
      <header className={css.pieceHead}>
        {touch && (
          <span className={css.tile} style={{ background: kindColor(touch.kind) }} aria-hidden="true" />
        )}
        {name && <span className={cx('code', css.inside)}>{name}</span>}
        <span className={css.where}>{sayLines(piece)}</span>
        {tools}
      </header>
      <pre className="selectable">
        <code>
          {piece.lines.slice(0, shown).map((row, i) => {
            const changed = row.kind !== 'same';
            const key = lineKey(piece.id, i);
            const on = changed && picked.has(key);
            return (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: the lines of a piece never move
                key={i}
                className={css.row}
                data-kind={row.kind}
                data-line={changed && mayPick ? key : undefined}
                data-picked={on || undefined}
              >
                <span className={css.edge} data-edge="">
                  {changed && mayPick && (
                    // biome-ignore lint/a11y/useSemanticElements: an input would take part in selecting the code
                    <span
                      className={css.pick}
                      role="checkbox"
                      aria-checked={on}
                      aria-label={`${row.kind === 'added' ? 'Added' : 'Removed'}: ${row.text.trim() || 'an empty line'}`}
                      tabIndex={first && i === start ? 0 : -1}
                    />
                  )}
                  {two && <span className={css.number} data-n={row.old ?? ''} />}
                  <span className={css.number} data-n={(two ? row.new : (row.new ?? row.old)) ?? ''} />
                </span>
                <span className={css.sign} data-sign={SIGN[row.kind]} />
                <span className={css.text}>
                  <CodePieces line={line(row)} />
                  {row.bare && <small className={css.bare}>no line break at the end</small>}
                  {'\n'}
                </span>
              </span>
            );
          })}
        </code>
      </pre>
    </section>
  );
});
