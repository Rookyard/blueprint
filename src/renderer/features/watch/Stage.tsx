/** One place at a time: what's happening, the code, and the small blueprint around it. */
import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';
import type { Range, SymbolNode } from '../../../shared';
import { folderOf } from '../../../shared';
import { useMotion } from '../../app/motion';
import { useGraph } from '../../state/graph';
import { useSettings } from '../../state/settings';
import { cx, Working } from '../../ui';
import { goTo } from '../../workspace/store';
import { MiniBlueprint } from '../blueprint/public';
import { CodeBox } from '../editor/public';
import { About } from '../notes/public';
import { DraftBlueprint } from './DraftBlueprint';
import type { Place } from './locate';
import { wireBetween, wireWord } from './scenes';
import css from './Watch.module.css';
import type { Saying } from './words';

export type Marks = Array<{ range: Range; tone: 'added' | 'changed' | 'removed' | 'focus' }>;

export const goToPlace = (place: Place) => {
  if (place.symbolId && useGraph.getState().graph.symbols[place.symbolId]) goTo({ symbolId: place.symbolId });
  else goTo({ path: place.path, range: place.changed ?? undefined });
};

export function Headline({
  saying,
  place,
  busy,
  color,
  children,
}: {
  saying: Saying;
  place: Place | null;
  busy?: 'write' | 'read' | 'run' | 'think' | null;
  color: string;
  children?: ReactNode;
}) {
  const folder = place ? folderOf(place.path) : '';
  const file = place?.path.slice(folder ? folder.length + 1 : 0);
  const words = (
    <h2 className={css.headline}>
      <span className={css.verb}>{saying.verb}</span>{' '}
      {saying.what && <span className={cx(css.what, 'code')}>{saying.what}</span>}
      {busy && (
        <span className={css.busy} style={{ color }}>
          <Working kind={busy} />
        </span>
      )}
    </h2>
  );
  return (
    <header className={css.head}>
      <div className={css.headWords}>
        {place?.symbolId ? <About target={{ symbolId: place.symbolId }}>{words}</About> : words}
        {place && file !== saying.what && (
          <button type="button" className={css.pathLink} title={place.path} onClick={() => goToPlace(place)}>
            {folder && <span>{folder}/</span>}
            {file}
          </button>
        )}
      </div>
      <div className={css.headTools}>{children}</div>
    </header>
  );
}

/** Names the wire the agent came along, when the two places are connected. */
export function Travelled({ from, to, color }: { from: Place | null; to: Place; color: string }) {
  const { calm } = useMotion();
  if (!from?.symbolId || !to.symbolId || from.symbolId === to.symbolId) return null;
  const wire = wireBetween(from.symbolId, to.symbolId);
  if (!wire) return null;
  const forward = wire.from === from.symbolId;
  const [left, right] = forward ? [from, to] : [to, from];
  return (
    <div className={css.travel}>
      <button type="button" className="code" onClick={() => goToPlace(left)} data-here={left === to}>
        {left.name}
      </button>
      <span className={css.travelWire}>
        <svg viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
          <line x1="0" y1="6" x2="100" y2="6" stroke="var(--line-2)" strokeWidth="2" />
          <motion.line
            x1={forward ? 0 : 100}
            y1="6"
            x2={forward ? 100 : 0}
            y2="6"
            stroke={color}
            strokeWidth="2"
            initial={calm ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.42, ease: [0.65, 0, 0.25, 1] }}
          />
        </svg>
        <small>{wireWord[wire.kind]}</small>
      </span>
      <button type="button" className="code" onClick={() => goToPlace(right)} data-here={right === to}>
        {right.name}
      </button>
    </div>
  );
}

const PAN = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1], none: [0, 0] } as const;
export type Pan = keyof typeof PAN;

/** Slides like a camera over a plan: along the wire, or up and down inside one file. */
export function Slide({ id, pan, children }: { id: string | number; pan: Pan; children: ReactNode }) {
  const { calm } = useMotion();
  const quick = { duration: 0.32, ease: [0.65, 0, 0.25, 1] as const };
  const variants = {
    enter: (to: Pan) => {
      const [x, y] = PAN[to];
      return to === 'none' ? { opacity: 0, y: 6 } : { x: `${x * 100}%`, y: `${y * 100}%`, opacity: 1 };
    },
    here: { x: 0, y: 0, opacity: 1, transition: pan === 'none' ? { duration: 0.2 } : quick },
    leave: (to: Pan) => {
      const [x, y] = PAN[to];
      return to === 'none'
        ? { opacity: 0, transition: { duration: 0.11 } }
        : { x: `${-x * 100}%`, y: `${-y * 100}%`, transition: quick };
    },
  };
  if (calm) return <div className={css.slide}>{children}</div>;
  return (
    <AnimatePresence initial={false} custom={pan}>
      <motion.div
        key={id}
        className={css.slide}
        custom={pan}
        variants={variants}
        initial="enter"
        animate="here"
        exit="leave"
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

export function Code({
  place,
  text,
  marks,
  follow,
}: {
  place: Place;
  text?: string;
  marks?: Marks;
  follow?: boolean;
}) {
  return (
    <div className={css.code}>
      <CodeBox
        path={place.path}
        range={place.range}
        text={text}
        marks={marks}
        follow={follow}
        onJump={() => goToPlace(place)}
      />
    </div>
  );
}

/** What a command printed. */
export function Output({
  title,
  text,
  running,
  waiting,
}: {
  title: string;
  text?: string;
  running: boolean;
  /** It hasn't run yet: it needs a yes first. */
  waiting?: boolean;
}) {
  return (
    <div className={css.output}>
      <pre className="selectable">
        <b>&gt; {title}</b>
        {text ? `\n${text.slice(-20_000)}` : ''}
      </pre>
      {running && !waiting && <Working kind="run" label="Still running" quiet />}
      {!running && !waiting && !text && <p className={css.quiet}>It printed nothing.</p>}
    </div>
  );
}

/** The blueprint around a place, or a drawing of the new box while the file isn't saved. */
export function Around({
  place,
  from,
  text,
  boxes,
  color,
  extra,
}: {
  place: Place | null;
  from?: Place | null;
  text?: string;
  /** Everything in that text. */
  boxes?: SymbolNode[];
  color: string;
  /** More boxes to mark. */
  extra?: Record<string, string>;
}) {
  const reach = useSettings((s) => s.watch.reach);
  const known = useGraph((s) => Boolean(place?.symbolId && s.graph.symbols[place.symbolId]));
  if (reach === 0 || !place?.symbolId) return null;
  if (!known) {
    return text === undefined ? null : (
      <section className={css.around} aria-label="Blueprint around it">
        <DraftBlueprint place={place} text={text} boxes={boxes} color={color} />
      </section>
    );
  }
  const marks: Record<string, string> = { ...extra, [place.symbolId]: color };
  if (from?.symbolId && !marks[from.symbolId] && wireBetween(from.symbolId, place.symbolId)) {
    marks[from.symbolId] = 'var(--ink-3)';
  }
  return (
    <section className={css.around} aria-label="Blueprint around it">
      <MiniBlueprint
        center={place.symbolId}
        reach={reach}
        marks={marks}
        onPick={(symbolId) => goTo({ symbolId })}
      />
    </section>
  );
}
