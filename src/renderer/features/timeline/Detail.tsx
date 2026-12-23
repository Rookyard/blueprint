/** One stop, opened up: what was asked, which files changed and how, and what it touched. */
import {
  ArrowSquareOut,
  ArrowUUpLeft,
  CaretLeft,
  Columns,
  DotsThree,
  FlagPennant,
  FunnelSimple,
  Scissors,
  TreeStructure,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FileEdit, Moment, SymbolId } from '../../../shared';
import { baseName, nameOfSymbol } from '../../../shared';
import { api } from '../../api';
import { agentColor, useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import {
  Button,
  Choice,
  cx,
  Empty,
  IconButton,
  Menu,
  type MenuItem,
  Tooltip,
  useActor,
  useDuring,
  Who,
} from '../../ui';
import { goTo } from '../../workspace/store';
import { MiniBlueprint } from '../blueprint/public';
import { SaidIn } from '../chat/public';
import { About } from '../notes/public';
import { goBackTo, openBeside, setPinned, takeOut, undoGoingBack } from './actions';
import { Change, type ReadSide } from './Change';
import css from './Detail.module.css';
import { FileList } from './FileList';
import { sayFull, sayMoment, stopKind, totals } from './rows';
import { StillOpen } from './StillOpen';
import { setFilter, useTimeline } from './store';

/**
 * What to show of a change: this file and function, or the function by its name when its file has moved
 * since, or else the first file.
 */
function find({ files }: Moment, path: string | null, wanted: SymbolId | null) {
  const name = wanted?.includes('#') ? nameOfSymbol(wanted) : null;
  const same = (f: FileEdit) => f.symbols.find((s) => name !== null && nameOfSymbol(s.id) === name);
  const file = files.find((f) => f.path === path) ?? files.find(same) ?? files[0];
  return { file, symbolId: (file && same(file)?.id) ?? wanted };
}

export function Detail({
  moment,
  isLatest,
  isNow,
  onBack,
  menu,
}: {
  moment: Moment;
  isLatest: boolean;
  /** The project is just like it was after this, so there's nothing to go back to. */
  isNow: boolean;
  /** Set when the line isn't next to it. */
  onBack?: () => void;
  menu: (moment: Moment) => MenuItem[];
}) {
  const path = useTimeline((s) => s.path);
  const wanted = useTimeline((s) => s.symbolId);
  const [show, setShow] = useState<'changes' | 'touched'>('changes');
  const { file, symbolId } = find(moment, path, wanted);
  const { plus, minus } = totals(moment);
  const kind = stopKind(moment);
  const { color } = useActor(moment.actor);
  const during = useDuring(moment.actor);
  const read = useCallback<ReadSide>(
    (at, side, run) => api.history.fileAt(moment.id, at, side, run),
    [moment.id],
  );
  // A short request reads better whole than as a title that stops halfway.
  const asked = moment.detail?.trim();
  const short = kind === 'turn' && asked && asked.length <= 160 && !asked.includes('\n') ? asked : undefined;
  const heading = moment.label ?? short ?? moment.title;
  return (
    <article className={css.detail} aria-label={moment.label ?? moment.title}>
      <header className={css.header}>
        <div className={css.top}>
          {onBack && <IconButton icon={CaretLeft} label="Back to the line" onClick={onBack} />}
          <div className={css.heading}>
            <h2 className={kind === 'turn' ? 'voice selectable' : 'selectable'}>{heading}</h2>
            <p className={css.meta}>
              <span>
                <SaidIn actor={moment.actor}>
                  <Who actor={moment.actor} />
                </SaidIn>
              </span>
              {moment.open ? (
                <StillOpen moment={moment} label="Still working on it" color={color} />
              ) : (
                <Tooltip text={sayFull(moment.at)}>
                  <time dateTime={moment.at}>{sayMoment(moment.at)}</time>
                </Tooltip>
              )}
              {during && <span>{during}</span>}
              {moment.files.length > 0 && (
                <span>
                  {moment.files.length === 1 ? '1 file' : `${moment.files.length} files`}
                  {plus > 0 && <ins>+{plus}</ins>}
                  {minus > 0 && <del>−{minus}</del>}
                </span>
              )}
            </p>
          </div>
          <div className={css.actions}>
            <Tooltip
              text={moment.pinned ? 'Unpin. It can be cleaned up when it gets old' : 'Pin. It stays forever'}
            >
              <button
                type="button"
                className={css.pin}
                aria-pressed={moment.pinned}
                aria-label={moment.pinned ? 'Unpin this point' : 'Pin this point'}
                onClick={() => void setPinned(moment, !moment.pinned)}
              >
                <FlagPennant size={16} weight={moment.pinned ? 'fill' : 'regular'} aria-hidden="true" />
              </button>
            </Tooltip>
            {moment.files.length > 0 && kind !== 'back' && (
              <Tooltip text="Remove this change and keep everything after it">
                <Button className={css.takeOut} icon={Scissors} onClick={() => void takeOut(moment)}>
                  Take out
                </Button>
              </Tooltip>
            )}
            <GoBackButton moment={moment} isLatest={isLatest} isNow={isNow} />
            <Menu items={() => menu(moment)} align="end">
              <button type="button" className={css.pin} aria-label="More for this point">
                <DotsThree size={18} weight="bold" aria-hidden="true" />
              </button>
            </Menu>
          </div>
        </div>
        {asked && asked !== heading && <Asked text={asked} typed={kind === 'turn'} />}
      </header>
      {file ? (
        <div className={css.body}>
          <FileList files={moment.files} picked={file.path} symbolId={symbolId} />
          <section className={css.change}>
            <div className={css.bar}>
              <Choice
                label="What to show"
                value={show}
                onChange={setShow}
                options={[
                  { value: 'changes', label: 'Changes' },
                  { value: 'touched', label: 'What it touched' },
                ]}
              />
              <span className={css.path} title={file.path}>
                {show === 'changes' && file.path}
              </span>
              {show === 'changes' && <FileActions {...{ moment, file, symbolId, isNow }} />}
            </div>
            <div className={css.stage}>
              {show === 'changes' ? (
                <Change id={moment.id} file={file} read={read} />
              ) : (
                <Touched moment={moment} symbolId={symbolId} />
              )}
            </div>
          </section>
        </div>
      ) : (
        <Nothing moment={moment} />
      )}
    </article>
  );
}

/** Going back to how things are already means nothing, so there it's one step further. */
function GoBackButton({ moment, isLatest, isNow }: { moment: Moment; isLatest: boolean; isNow: boolean }) {
  if (isNow && moment.files.length === 0)
    return <span className={css.already}>The project is like this now</span>;
  if (isLatest && isNow && moment.kind === 'went-back') {
    return (
      <Button look="primary" icon={ArrowUUpLeft} onClick={() => void undoGoingBack(moment)}>
        Undo this
      </Button>
    );
  }
  const side = isNow ? 'before' : 'after';
  return (
    <Button
      look="primary"
      icon={ArrowUUpLeft}
      onClick={() => void goBackTo({ momentId: moment.id, side, scope: { kind: 'project' } })}
    >
      {isNow ? 'Go back to before this' : 'Go back to here'}
    </Button>
  );
}

/** The whole request, when the heading is only its beginning. When nobody typed it, it's a note from the app. */
function Asked({ text, typed }: { text: string; typed: boolean }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 220 || text.split('\n').length > 3;
  return (
    <div className={css.asked}>
      <p className={cx(typed && 'voice', 'selectable', !open && css.short)}>{text}</p>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Show less' : 'Show all of it'}
        </button>
      )}
    </div>
  );
}

function FileActions({
  moment,
  file,
  symbolId,
  isNow,
}: {
  moment: Moment;
  file: FileEdit;
  symbolId: string | null;
  isNow: boolean;
}) {
  const symbol = file.symbols.find((s) => s.id === symbolId);
  const back = (side: 'before' | 'after', id?: SymbolId) =>
    void goBackTo({
      momentId: moment.id,
      side,
      scope: id ? { kind: 'symbol', symbolId: id } : { kind: 'files', paths: [file.path] },
    });
  const items = (): MenuItem[] => [
    { heading: baseName(file.path) },
    ...(file.after !== null
      ? [{ label: 'Bring back this version', icon: ArrowUUpLeft, run: () => back('after') }]
      : []),
    ...(file.before !== null
      ? [{ label: 'Bring back the version before', icon: ArrowUUpLeft, run: () => back('before') }]
      : [{ label: 'Go back to before it existed', icon: ArrowUUpLeft, run: () => back('before') }]),
    { label: 'Take out this change', icon: Scissors, run: () => void takeOut(moment, [file.path]) },
    ...(symbol
      ? ([
          'divider',
          { heading: symbol.name },
          ...(symbol.change !== 'removed'
            ? [
                {
                  label: 'Bring back only this function',
                  icon: ArrowUUpLeft,
                  run: () => back('after', symbol.id),
                },
              ]
            : []),
          ...(symbol.change !== 'added'
            ? [
                {
                  label: 'Bring back this function from before',
                  icon: ArrowUUpLeft,
                  run: () => back('before', symbol.id),
                },
              ]
            : []),
          { label: 'Show in the blueprint', icon: TreeStructure, run: () => goTo({ blueprint: symbol.id }) },
          {
            label: 'Only changes to this function',
            icon: FunnelSimple,
            run: () => setFilter({ symbolId: symbol.id, path: undefined }),
          },
        ] satisfies MenuItem[])
      : []),
    'divider',
    {
      label: 'Only changes to this file',
      icon: FunnelSimple,
      run: () => setFilter({ path: file.path, symbolId: undefined }),
    },
    { label: "Go to today's file", icon: ArrowSquareOut, run: () => goTo({ path: file.path }) },
  ];
  return (
    <span className={css.fileActions}>
      {symbol && symbol.change !== 'removed' && !isNow && (
        <Button look="quiet" className={css.bringBack} onClick={() => back('after', symbol.id)}>
          Bring back {symbol.name}
        </Button>
      )}
      <IconButton
        icon={Columns}
        label="Open this version beside today's"
        onClick={() => void besideNow(moment, file)}
      />
      <Menu items={items} align="end">
        <button type="button" className={css.pin} aria-label={`More for ${baseName(file.path)}`}>
          <DotsThree size={18} weight="bold" aria-hidden="true" />
        </button>
      </Menu>
    </span>
  );
}
async function besideNow(moment: Moment, file: FileEdit) {
  const exists = (await api.files.all()).includes(file.path);
  openBeside(moment.id, file.path, file.after === null && !file.notKept ? 'before' : 'after', exists);
}

/** Every function of the change with the boxes around it, or only the one picked in the list. */
function Touched({ moment, symbolId }: { moment: Moment; symbolId: string | null }) {
  const agents = useAgents((s) => s.connected);
  const known = useGraph((s) => s.graph.symbols);
  const [all, setAll] = useState(false);
  const touched = useMemo(
    () => moment.files.flatMap((file) => file.symbols.map((symbol) => ({ ...symbol, path: file.path }))),
    [moment.files],
  );
  const marks = useMemo(() => {
    const color = moment.actor.kind === 'agent' ? agentColor(agents, moment.actor.agentId) : 'var(--accent)';
    return Object.fromEntries(touched.map((s) => [s.id, color]));
  }, [touched, moment.actor, agents]);

  const here = touched.filter((s) => known[s.id]);
  const gone = touched.filter((s) => !known[s.id]);
  const picked = here.filter((s) => s.id === symbolId);
  const wanted = picked.length > 0 ? picked : here;
  const shown = all ? wanted : wanted.slice(0, 12);
  if (here.length === 0) {
    return (
      <Empty
        title="No boxes to show"
        text={
          touched.length > 0
            ? "The functions this change touched aren't in the project anymore."
            : "This change didn't touch any function."
        }
      />
    );
  }
  return (
    <div className={css.touched}>
      {shown.map((symbol) => (
        <section key={symbol.id} aria-label={symbol.name}>
          <p>
            {TOUCHED_WORDS[symbol.change]} <span className="code">{symbol.name}</span> in{' '}
            {baseName(symbol.path)}
          </p>
          <MiniBlueprint center={symbol.id} reach={1} marks={marks} onPick={(id) => goTo({ symbolId: id })} />
        </section>
      ))}
      {shown.length < wanted.length && (
        <Button look="quiet" onClick={() => setAll(true)}>
          {`Show ${wanted.length - shown.length} more`}
        </Button>
      )}
      {picked.length === 0 && gone.length > 0 && (
        <p>Not in the project anymore: {gone.map((s) => s.name).join(', ')}</p>
      )}
    </div>
  );
}
const TOUCHED_WORDS = { added: 'Added', changed: 'Changed', removed: 'Removed' } as const;

function Nothing({ moment }: { moment: Moment }) {
  const [files, setFiles] = useState<string[] | null>(null);
  useEffect(() => {
    let current = true;
    void api.history.treeAt(moment.id, 'after').then(
      (list) => current && setFiles(list),
      () => current && setFiles([]),
    );
    return () => {
      current = false;
    };
  }, [moment.id]);
  const about = {
    start: 'The project as it was the first time you opened it here.',
    safety: 'A copy of everything, made right before that.',
    checkpoint: 'You saved this point by hand.',
  } as Record<string, string>;
  return (
    <div className={css.nothing}>
      <p>{about[moment.kind] ?? 'What was changed here was put back again in the same go.'}</p>
      {files && files.length > 0 && (
        <>
          <h3>{files.length === 1 ? '1 file' : `${files.length} files`} at this point</h3>
          <ul>
            {files.slice(0, 300).map((path) => (
              <li key={path}>
                <About target={{ path }}>
                  <button type="button" onClick={() => openBeside(moment.id, path, 'after', false)}>
                    {path}
                  </button>
                </About>
              </li>
            ))}
            {files.length > 300 && <li>and {files.length - 300} more</li>}
          </ul>
        </>
      )}
    </div>
  );
}
