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
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { FileEdit, Moment, SymbolId, TouchedSymbol } from '../../../shared';
import { baseName, folderOf } from '../../../shared';
import { api } from '../../api';
import { agentColor, useAgents } from '../../state/agents';
import { useGraph } from '../../state/graph';
import { Button, Choice, cx, Empty, IconButton, Menu, type MenuItem, Tooltip, Who, Working } from '../../ui';
import { goTo } from '../../workspace/store';
import { MiniBlueprint } from '../blueprint/public';
import { DiffView } from '../editor/public';
import { fileIcon } from '../files/public';
import { About } from '../notes/public';
import { goBackTo, openBeside, setPinned, takeOut } from './actions';
import css from './Detail.module.css';
import { sayFull, sayMoment, stopKind, totals } from './rows';
import { lookAt, setFilter, useTimeline } from './store';

export function Detail({
  moment,
  isLatest,
  onBack,
  menu,
}: {
  moment: Moment;
  /** Nothing has changed since, so there's nothing to go back to. */
  isLatest: boolean;
  /** Set when the line isn't next to it. */
  onBack?: () => void;
  menu: (moment: Moment) => MenuItem[];
}) {
  const path = useTimeline((s) => s.path);
  const symbolId = useTimeline((s) => s.symbolId);
  const [show, setShow] = useState<'changes' | 'touched'>('changes');
  const file = moment.files.find((f) => f.path === path) ?? moment.files[0];
  const { plus, minus } = totals(moment);
  const kind = stopKind(moment);
  const symbols = useMemo(() => moment.files.flatMap((f) => f.symbols), [moment.files]);
  const known = useGraph((s) => s.graph.symbols);
  const center =
    symbolId && known[symbolId] && symbols.some((s) => s.id === symbolId)
      ? symbolId
      : symbols.find((s) => known[s.id])?.id;

  // A short request reads better whole than as a title that stops halfway.
  const asked = moment.detail?.trim();
  const short = asked && asked.length <= 160 && !asked.includes('\n') ? asked : undefined;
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
                <Who actor={moment.actor} />
              </span>
              <Tooltip text={sayFull(moment.at)}>
                <time dateTime={moment.at}>{sayMoment(moment.at)}</time>
              </Tooltip>
              {moment.files.length > 0 && (
                <span>
                  {moment.files.length === 1 ? '1 file' : `${moment.files.length} files`}
                  {plus > 0 && <ins>+{plus}</ins>}
                  {minus > 0 && <del>−{minus}</del>}
                </span>
              )}
              {moment.open && <Working kind="write" label="Still working on it" />}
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
            {moment.files.length > 0 && kind !== 'start' && (
              <Tooltip text="Remove this change and keep everything after it">
                <Button icon={Scissors} onClick={() => void takeOut(moment)}>
                  Take out
                </Button>
              </Tooltip>
            )}
            {isLatest ? (
              moment.files.length > 0 && (
                <Button
                  look="primary"
                  icon={ArrowUUpLeft}
                  onClick={() =>
                    void goBackTo({ momentId: moment.id, side: 'before', scope: { kind: 'project' } })
                  }
                >
                  Go back to before this
                </Button>
              )
            ) : (
              <Button
                look="primary"
                icon={ArrowUUpLeft}
                onClick={() =>
                  void goBackTo({ momentId: moment.id, side: 'after', scope: { kind: 'project' } })
                }
              >
                Go back to here
              </Button>
            )}
            <Menu items={() => menu(moment)} align="end">
              <button type="button" className={css.pin} aria-label="More for this point">
                <DotsThree size={18} weight="bold" aria-hidden="true" />
              </button>
            </Menu>
          </div>
        </div>
        {asked && asked !== heading && <Asked text={asked} />}
      </header>
      {file ? (
        <div className={css.body}>
          <FileList moment={moment} picked={file.path} symbolId={symbolId} />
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
              {show === 'changes' && <FileActions moment={moment} file={file} symbolId={symbolId} />}
            </div>
            <div className={css.stage}>
              {show === 'changes' ? (
                <Change moment={moment} file={file} />
              ) : (
                <Touched moment={moment} symbols={symbols} center={center} />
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

/** The whole request, when the heading is only its beginning. */
function Asked({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 220 || text.split('\n').length > 3;
  return (
    <div className={css.asked}>
      <p className={cx('voice', 'selectable', !open && css.short)}>{text}</p>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Show less' : 'Show all of it'}
        </button>
      )}
    </div>
  );
}

const CHANGE_WORDS = { added: 'new', changed: '', removed: 'gone', moved: 'moved' } as const;
function FileList({ moment, picked, symbolId }: { moment: Moment; picked: string; symbolId: string | null }) {
  const list = useRef<HTMLUListElement>(null);
  // Hundreds of files can change at once. The first ones are enough until someone wants the rest.
  const [all, setAll] = useState(false);
  const files = all ? moment.files : moment.files.slice(0, 200);
  return (
    <nav className={css.files} aria-label="Files that changed">
      <ul ref={list}>
        {files.map((file) => {
          const Glyph = fileIcon(file.path);
          const isPicked = file.path === picked;
          return (
            <li key={file.path}>
              <button
                type="button"
                className={css.file}
                aria-current={isPicked}
                title={file.from ? `${file.from} moved to ${file.path}` : file.path}
                onClick={() => lookAt(file.path)}
              >
                <Glyph size={15} aria-hidden="true" />
                <span className={css.name} data-change={file.change}>
                  {baseName(file.path)}
                  <small>{folderOf(file.path)}</small>
                </span>
                {CHANGE_WORDS[file.change] && (
                  <span className={css.word} data-change={file.change}>
                    {CHANGE_WORDS[file.change]}
                  </span>
                )}
                <Counts file={file} />
              </button>
              {isPicked && file.symbols.length > 0 && (
                <ul className={css.symbols}>
                  {file.symbols.map((symbol) => (
                    <SymbolRow
                      key={symbol.id}
                      symbol={symbol}
                      path={file.path}
                      picked={symbol.id === symbolId}
                    />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {files.length < moment.files.length && (
        <Button look="quiet" onClick={() => setAll(true)}>
          {`Show ${moment.files.length - files.length} more files`}
        </Button>
      )}
    </nav>
  );
}
function Counts({ file }: { file: FileEdit }) {
  if (file.notKept) return <span className={css.counts}>big</span>;
  if (file.plus === 0 && file.minus === 0) return null;
  return (
    <span className={css.counts}>
      {file.plus > 0 && <ins>+{file.plus}</ins>}
      {file.minus > 0 && <del>−{file.minus}</del>}
    </span>
  );
}
function SymbolRow({ symbol, path, picked }: { symbol: TouchedSymbol; path: string; picked: boolean }) {
  return (
    <li>
      <About target={{ symbolId: symbol.id }}>
        <button
          type="button"
          className={css.symbol}
          aria-pressed={picked}
          onClick={() => lookAt(path, picked ? null : symbol.id)}
        >
          <span className={css.symbolMark} data-change={symbol.change} aria-hidden="true" />
          <span className="code">{symbol.name}</span>
          {symbol.change !== 'changed' && <small>{symbol.change === 'added' ? 'new' : 'gone'}</small>}
        </button>
      </About>
    </li>
  );
}

function FileActions({
  moment,
  file,
  symbolId,
}: {
  moment: Moment;
  file: FileEdit;
  symbolId: string | null;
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
      {symbol && symbol.change !== 'removed' && (
        <Button look="quiet" onClick={() => back('after', symbol.id)}>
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

interface Sides {
  before: string | null;
  after: string | null;
}
type Loaded = { state: 'text'; parts: Sides[] } | { state: 'binary' | 'lost' | 'big' } | { state: 'reading' };

/** Both sides of one file. Reads a little later while someone is dragging through many stops. */
function useSides(moment: Moment, file: FileEdit): { loaded: Loaded; of: string } {
  const [result, setResult] = useState<{ loaded: Loaded; of: string }>({
    loaded: { state: 'reading' },
    of: '',
  });
  const { path, from, notKept, binary, before, after } = file;
  const runs = file.runs?.length ?? 0;
  const { id } = moment;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `after` tells that an open turn wrote again
  useEffect(() => {
    if (notKept || binary) {
      setResult({ loaded: { state: notKept ? 'big' : 'binary' }, of: path });
      return;
    }
    let current = true;
    const read = async () => {
      const side = async (which: 'before' | 'after', run?: number) => {
        const at = which === 'before' && from ? from : path;
        const version = await api.history.fileAt(id, at, which, run);
        if (version.exists && version.text === null) throw new Error('lost');
        return version.text;
      };
      const list = runs > 1 ? [...Array(runs).keys()] : [undefined];
      const parts = await Promise.all(
        list.map(async (run) => ({ before: await side('before', run), after: await side('after', run) })),
      );
      if (current) setResult({ loaded: { state: 'text', parts }, of: path });
    };
    const timer = setTimeout(() => {
      read().catch(() => current && setResult({ loaded: { state: 'lost' }, of: path }));
    }, 40);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [id, path, from, notKept, binary, before, after, runs]);
  return result;
}

function Change({ moment, file }: { moment: Moment; file: FileEdit }) {
  const { loaded, of } = useSides(moment, file);
  if (loaded.state === 'reading') return null;
  const say = (text: ReactNode) => <p className={css.note}>{text}</p>;
  if (loaded.state === 'big') {
    return say('This file is too big to keep copies of. The limit is in Settings, under Timeline.');
  }
  if (loaded.state === 'binary')
    return say("This file isn't text, so there's no change to show. It can still be brought back.");
  if (loaded.state !== 'text') return say("The saved copy of this version is damaged, so it can't be shown.");
  const { parts } = loaded;
  if (parts.length === 1 && parts[0]) {
    return (
      <>
        {file.change === 'moved' &&
          file.plus + file.minus === 0 &&
          say(`Moved from ${file.from}. Nothing inside changed.`)}
        <DiffView path={of} before={parts[0].before} after={parts[0].after} fold />
      </>
    );
  }
  return (
    <div className={css.parts}>
      {say('Someone else changed this file in the middle. These are only the changes made here, in order.')}
      {parts.map((part, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: parts are only ever added at the end
        <DiffView key={i} path={of} before={part.before} after={part.after} fold fit />
      ))}
    </div>
  );
}

function Touched({
  moment,
  symbols,
  center,
}: {
  moment: Moment;
  symbols: TouchedSymbol[];
  center: SymbolId | undefined;
}) {
  const agents = useAgents((s) => s.connected);
  const marks = useMemo(() => {
    const color = moment.actor.kind === 'agent' ? agentColor(agents, moment.actor.agentId) : 'var(--accent)';
    return Object.fromEntries(symbols.map((s) => [s.id, color]));
  }, [symbols, moment.actor, agents]);
  if (!center) {
    return (
      <Empty
        title="No boxes to show"
        text={
          symbols.length > 0
            ? "The functions this change touched aren't in the project anymore."
            : "This change didn't touch any function."
        }
      />
    );
  }
  return <MiniBlueprint center={center} reach={1} marks={marks} onPick={(id) => goTo({ symbolId: id })} />;
}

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
    safety: 'A copy of everything, made right before going back.',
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
                <button type="button" onClick={() => openBeside(moment.id, path, 'after', false)}>
                  {path}
                </button>
              </li>
            ))}
            {files.length > 300 && <li>and {files.length - 300} more</li>}
          </ul>
        </>
      )}
    </div>
  );
}
