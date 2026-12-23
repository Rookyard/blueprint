/** One box. Its name, where it lives, what goes in on the left and what it calls on the right. */
import { NotePencil } from '@phosphor-icons/react';
import { type CSSProperties, memo } from 'react';
import type { Moment } from '../../../shared';
import { pathOfSymbol } from '../../../shared';
import { useHistory } from '../../state/history';
import { useNotesFor } from '../../state/notes';
import { cx, sayWhen, useActor, Working } from '../../ui';
import { goTo } from '../../workspace/store';
import { About } from '../notes/public';
import css from './Box.module.css';
import { kindIcon } from './kindIcon';
import type { BoxMark } from './marked';
import { pinWords, type Size, shortType } from './model/measure';
import type { Pin, Row, SceneBox } from './model/scene';
import { kindWord, sayBox } from './model/words';
import { isPlace, kindColor, type LiveMark, useHot, useSheet } from './sheet';

export interface BoxProps {
  box: SceneBox;
  size: Size;
  /** Just arrived on a sheet that was already showing. */
  fresh?: boolean;
  /** Agents working in it right now, and the rows they're on. */
  live?: LiveMark[];
  liveRows?: ReadonlyMap<string, LiveMark>;
  /** What other features say about it, such as the debugger. */
  marks?: BoxMark[];
  rowMarks?: ReadonlyMap<string, BoxMark[]>;
  /** The one box that Tab stops at. Arrow keys go to the others. */
  tabStop?: boolean;
}

export const Box = memo(function Box(props: BoxProps) {
  const { box, size, fresh, live, liveRows, marks, rowMarks, tabStop } = props;
  const { atlas, actions, hot } = useSheet();
  const selected = useHot((h) => h.selected === box.id || h.others.has(box.id));
  const Glyph = kindIcon(box.kind);
  const symbol = !isPlace(box.kind);
  const agent = live?.[0];
  const mark = marks?.find((m) => m.look !== 'point');
  const point = marks?.find((m) => m.look === 'point');
  const says = marks?.flatMap((m) => (m.look === 'way' || !m.says ? [] : m.says)).join(', ');
  const style = {
    width: size.width,
    height: size.height,
    '--kind': kindColor(box.tint),
    ...(agent && { '--agent': agent.color }),
    ...(mark && { '--mark': mark.color }),
  } as CSSProperties;

  const root = (
    // biome-ignore lint/a11y/useSemanticElements: a group with a name is what a box is, and a fieldset isn't
    <div
      role="group"
      aria-label={says ? `${says}. ${sayBox(box, atlas)}` : sayBox(box, atlas)}
      aria-roledescription="box"
      tabIndex={tabStop ? 0 : -1}
      data-box={box.id}
      data-look={box.look}
      data-outside={box.outside || undefined}
      data-selected={selected || undefined}
      data-draft={box.draft || undefined}
      data-live={agent ? true : undefined}
      data-mark={mark?.look}
      data-fresh={fresh || undefined}
      className={css.box}
      style={style}
      onPointerEnter={() => hot.setState({ hovered: box.id })}
      onPointerLeave={() => hot.setState({ hovered: null, pin: null })}
    >
      {box.look === 'chip' ? (
        <div className={css.chip}>
          <Glyph size={13} aria-hidden="true" />
          <span className="code">{box.name}</span>
        </div>
      ) : (
        <>
          {box.wiredIn && <span className={css.socket} aria-hidden="true" />}
          <header className={css.head}>
            <Glyph size={15} aria-hidden="true" />
            <span className={cx('code', css.name)}>{box.name}</span>
            {box.look === 'full' && (
              <span className={css.kind}>
                {box.change === 'added' ? 'new' : kindWord(box.kind, box.name, box.node)}
              </span>
            )}
          </header>
          <div className={css.where}>
            <span>{box.where}</span>
            {(box.look === 'full' || box.look === 'short') && box.id.includes('#') && (
              <Notes id={box.id} short={box.look === 'short'} />
            )}
          </div>
          {box.look === 'full' && <Pins box={box} />}
          {(box.look === 'file' || box.look === 'group') && box.rows.length > 0 && (
            <ul className={css.rows} aria-hidden="true">
              {box.rows.map((row) => (
                <InsideRow
                  key={row.id}
                  box={box}
                  row={row}
                  live={liveRows?.get(row.id)}
                  marks={rowMarks?.get(row.id)}
                />
              ))}
            </ul>
          )}
          {box.look === 'full' && box.returns && (
            <footer className={css.foot} title={box.returns}>
              gives <span className="code">{shortType(box.returns)}</span>
            </footer>
          )}
        </>
      )}
    </div>
  );

  return (
    <>
      {symbol && !box.outside ? (
        <About
          target={box.kind === 'file' ? { path: box.node?.path ?? box.id } : { symbolId: box.id }}
          side="top"
          patient
        >
          {root}
        </About>
      ) : symbol ? (
        <About target={{ symbolId: box.id }} side="top" patient>
          {root}
        </About>
      ) : (
        root
      )}
      {point && (
        <span
          className={css.point}
          style={{ background: point.color }}
          title={point.says}
          aria-hidden="true"
        />
      )}
      {(agent || mark?.says) && <Tags marks={live ?? []} here={mark?.says ? mark : undefined} />}
      {box.look === 'full' && !agent && <LastChange box={box} />}
      {box.moreIn > 0 && <Stub side="in" count={box.moreIn} onOpen={() => actions.more(box.id, 'in')} />}
      {box.moreOut > 0 && box.look === 'short' && (
        <Stub side="out" count={box.moreOut} onOpen={() => actions.more(box.id, 'out')} />
      )}
    </>
  );
});

/** A short piece of wire that leads off the sheet. */
function Stub({ side, count, onOpen }: { side: 'in' | 'out'; count: number; onOpen: () => void }) {
  const says = side === 'in' ? `Show ${count} more that use this` : `Show ${count} more that this uses`;
  return (
    <button
      type="button"
      tabIndex={-1}
      className={cx(css.stub, 'nodrag')}
      data-side={side}
      title={says}
      onClick={onOpen}
    >
      <span>{count} more</span>
    </button>
  );
}

function Pins({ box }: { box: SceneBox }) {
  if (box.inputs.length === 0 && box.outputs.length === 0) return null;
  return (
    <div className={css.pins} aria-hidden="true">
      <ul>
        {box.inputs.map((pin) => (
          <li key={pin.id} title={pin.type ? `${pin.label}: ${pin.type}` : undefined}>
            {!pin.more && <span className={css.input} />}
            <span className={cx('code', pin.more ? css.quiet : undefined)}>
              {pinWords(pin)}
              {pin.optional && !pin.more && <i>?</i>}
            </span>
            {pin.type && <span className={cx('code', css.type)}>{shortType(pin.type)}</span>}
          </li>
        ))}
      </ul>
      <ul>
        {box.outputs.map((pin) => (
          <li key={pin.id}>
            <OutPin box={box} pin={pin} />
          </li>
        ))}
      </ul>
    </div>
  );
}
function OutPin({ box, pin }: { box: SceneBox; pin: Pin }) {
  const { actions, hot } = useSheet();
  const open = () => {
    if (pin.more) actions.more(box.id, 'out');
    else if (pin.wired) actions.select(pin.id);
    else actions.bring(pin.id);
  };
  return (
    <button
      type="button"
      tabIndex={-1}
      className={cx(css.output, 'nodrag')}
      data-wired={pin.wired || undefined}
      data-more={pin.more ? true : undefined}
      title={pin.more || pin.wired ? undefined : `Show ${pin.label} here too`}
      onClick={(e) => {
        e.stopPropagation();
        open();
      }}
      onPointerEnter={() => hot.setState({ pin: `${box.id} ${pin.id}` })}
      onPointerLeave={() => hot.setState({ pin: null })}
    >
      <span className="code">{pinWords(pin)}</span>
      <span className={css.dot} />
    </button>
  );
}

function InsideRow({
  box,
  row,
  live,
  marks,
}: {
  box: SceneBox;
  row: Row;
  live?: LiveMark;
  marks?: BoxMark[];
}) {
  const { actions } = useSheet();
  const mark = marks?.find((m) => m.look !== 'point');
  const point = marks?.find((m) => m.look === 'point');
  const style = {
    '--kind': kindColor(row.kind),
    ...(live && { '--agent': live.color }),
    ...(mark && { '--mark': mark.color }),
  } as CSSProperties;
  if (row.more) {
    return (
      <li className={css.row} style={style}>
        <span className={css.quiet}>{row.more} more</span>
      </li>
    );
  }
  const button = (
    <button
      type="button"
      tabIndex={-1}
      className="nodrag"
      data-tour-row={row.id}
      onClick={(e) => {
        e.stopPropagation();
        actions.enter(row.id);
      }}
    >
      {box.look === 'file' && <span className={css.tile} />}
      <span className={cx('code', css.rowName)}>{row.name}</span>
      {row.tiles && (
        <span className={css.tiles}>
          {row.tiles.map((t) => (
            <span key={t.id} className={css.tile} style={{ background: kindColor(t.kind) }} />
          ))}
          {row.extra ? <small>+{row.extra}</small> : null}
        </span>
      )}
    </button>
  );
  return (
    <li
      className={css.row}
      style={style}
      data-live={live ? true : undefined}
      data-mark={mark?.look}
      data-inner={row.inner}
    >
      {point && <span className={css.rowPoint} style={{ background: point.color }} title={point.says} />}
      <RowChange id={row.id} />
      {row.wiredIn && <span className={css.rowIn} />}
      {isPlace(box.kind) && /^(area|folder):/.test(row.id) ? (
        button
      ) : (
        <About target={row.id.includes('#') ? { symbolId: row.id } : { path: row.id }}>{button}</About>
      )}
      {row.wiredOut && <span className={css.rowOut} />}
    </li>
  );
}

function Notes({ id, short }: { id: string; short: boolean }) {
  const open = useNotesFor({ symbolId: id }).filter((n) => !n.done);
  const first = open[0];
  if (!first) return null;
  return (
    <button
      type="button"
      tabIndex={-1}
      className={cx(css.notes, 'nodrag')}
      title={first.title}
      onClick={(e) => {
        e.stopPropagation();
        goTo({ noteId: first.id });
      }}
    >
      <NotePencil size={12} aria-hidden="true" />
      {short ? open.length > 1 && open.length : open.length === 1 ? 'note' : `${open.length} notes`}
    </button>
  );
}

const DAY = 24 * 60 * 60 * 1000;
/** The newest change to a box, when it's from the last day. The first copy of a project isn't a change. */
export function useLastChange(box: Pick<SceneBox, 'id' | 'node'>): Moment | undefined {
  return useHistory((s) =>
    s.moments.find((m) => m.kind !== 'start' && m.files.some((f) => f.symbols.some((t) => t.id === box.id))),
  );
}
const isNews = (moment: Moment) => Date.now() - new Date(moment.at).getTime() < DAY;
/** Who changed this file or function lately: a bar at the edge, like beside changed lines in the editor. */
function RowChange({ id }: { id: string }) {
  const moment = useHistory((s) =>
    s.moments.find(
      (m) => m.kind !== 'start' && m.files.some((f) => f.path === id || f.symbols.some((t) => t.id === id)),
    ),
  );
  return moment && isNews(moment) ? <RowChangeBar moment={moment} /> : null;
}
function RowChangeBar({ moment }: { moment: Moment }) {
  const { name, color } = useActor(moment.actor);
  return (
    <span
      className={css.rowChange}
      style={{ background: color }}
      title={`Changed by ${name}, ${sayWhen(moment.at)}`}
    />
  );
}
function LastChange({ box }: { box: SceneBox }) {
  const moment = useLastChange(box);
  if (!moment || !isNews(moment)) return null;
  return <Changed moment={moment} box={box} />;
}
function Changed({ moment, box }: { moment: Moment; box: SceneBox }) {
  const { name, color } = useActor(moment.actor);
  return (
    <button
      type="button"
      tabIndex={-1}
      className={cx(css.caption, 'nodrag')}
      onClick={() => goTo({ momentId: moment.id, path: pathOfSymbol(box.id), symbolId: box.id })}
    >
      <span style={{ background: color }} aria-hidden="true" />
      {name}, {sayWhen(moment.at)}
    </button>
  );
}

const DOING: Partial<Record<LiveMark['doing'], 'write' | 'read' | 'run'>> = {
  edit: 'write',
  move: 'write',
  delete: 'write',
  note: 'write',
  read: 'read',
  search: 'read',
  fetch: 'read',
  run: 'run',
};
function Tags({ marks, here }: { marks: LiveMark[]; here?: BoxMark }) {
  // The same agent in two conversations is still one name.
  const names = marks.filter((m, i) => marks.findIndex((o) => o.agentId === m.agentId) === i);
  const shown = names.length > 2 ? names.slice(0, 1) : names;
  return (
    <div className={css.tags}>
      {here && (
        <span className={css.tag} style={{ background: here.color }} data-here-mark="">
          {here.says}
        </span>
      )}
      {shown.map((m) => (
        <span key={m.sessionId} className={css.tag} style={{ background: m.color, color: m.ink }}>
          {m.name}
          <Working kind={DOING[m.doing] ?? 'think'} />
        </span>
      ))}
      {names.length > shown.length && (
        <span className={css.tag} title={names.map((m) => m.name).join(', ')}>
          {names.length - shown.length} more
        </span>
      )}
    </div>
  );
}
