/** A file both sides changed. Piece by piece: yours, theirs, both, or something new. Nothing is written until all are settled. */
import { ArrowSquareOut, CaretLeft, Check } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { baseName, type FileContent, type GitFile, type GitReady } from '../../../shared';
import { api } from '../../api';
import { useGit } from '../../state/git';
import { Button, Empty, IconButton, toastError } from '../../ui';
import { goTo } from '../../workspace/store';
import { saveFile, unsavedFiles } from '../editor/public';
import { fileIcon } from '../files/public';
import { settle } from './actions';
import css from './Clash.module.css';
import { type ClashPart, clashesIn, clashParts, linesFor, putTogether, type Settled } from './clash-parts';
import { Slow } from './Difference';
import { CLASH_WORDS, many } from './words';

type Piece = Extract<ClashPart, { kind: 'clash' }>;
/** Lines of the rest of the file shown around each piece. */
const AROUND = 4;

export function Clash({ git, file, onBack }: { git: GitReady; file: GitFile; onBack?: () => void }) {
  const { path } = file;
  const Glyph = fileIcon(path);
  const two = file.clash === 'both-changed' || file.clash === 'both-added';
  return (
    <section className={css.clash} aria-label={`Settle ${baseName(path)}`}>
      <header className={css.bar}>
        {onBack && <IconButton icon={CaretLeft} label="Back to the list" onClick={onBack} />}
        <h2>
          <Glyph size={16} aria-hidden="true" />
          <span>{baseName(path)}</span>
          <small>{file.clash && CLASH_WORDS[file.clash]}</small>
        </h2>
        <Button icon={ArrowSquareOut} onClick={() => goTo({ path })}>
          Open in the editor
        </Button>
      </header>
      {two ? <Pieces git={git} path={path} /> : <OneOrOther git={git} file={file} />}
    </section>
  );
}

/** One side has the file and the other doesn't, or there are no lines to choose from. */
function OneOrOther({ git, file, why }: { git: GitReady; file: GitFile; why?: string }) {
  const theirs = (git.middle?.of !== 'revert' && git.middle?.theirs) || 'the other side';
  const { path, clash } = file;
  const [ours, other] = {
    'we-removed': ['Leave it out', `Take it from ${theirs}`],
    'they-removed': ['Keep my file', 'Remove it'],
    'both-removed': ['Remove it', null],
    'both-changed': ['Keep my file', `Take the one from ${theirs}`],
    'both-added': ['Keep my file', `Take the one from ${theirs}`],
  }[clash ?? 'both-changed'] as [string, string | null];
  const text = {
    'we-removed': `You removed this file, and ${theirs} went on changing it.`,
    'they-removed': `${theirs} removed this file, and you went on changing it.`,
    'both-removed': 'Both sides removed or moved this file.',
    'both-changed': 'Both sides changed this file, and there are no lines to choose from.',
    'both-added': 'Both sides made a file with this name.',
  }[clash ?? 'both-changed'];
  return (
    <Empty title={why ? 'Settled by hand?' : 'Which one stays?'} text={why ?? text}>
      {why ? (
        <Button look="primary" icon={Check} onClick={() => void settle(path, 'by-hand')}>
          It's settled
        </Button>
      ) : null}
      <Button onClick={() => void settle(path, 'ours')}>{ours}</Button>
      {other && <Button onClick={() => void settle(path, 'theirs')}>{other}</Button>}
    </Empty>
  );
}

function Pieces({ git, path }: { git: GitReady; path: string }) {
  const [content, setContent] = useState<FileContent | null>(null);
  const [settled, setSettled] = useState<Record<number, Settled>>({});
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const tally = useRef<HTMLDivElement>(null);
  const version = useGit((s) => (s.git.kind === 'ready' ? s.git.version : 0));
  // biome-ignore lint/correctness/useExhaustiveDependencies: the file may have been changed in the editor
  useEffect(() => {
    let current = true;
    api.files.read(path).then(
      (next) => current && setContent((old) => (old?.hash === next.hash ? old : next)),
      (error) => current && toastError(error),
    );
    return () => {
      current = false;
    };
  }, [path, version]);
  const text = content?.text ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another text has other pieces
  useEffect(() => setSettled({}), [text]);
  const moving = git.middle?.of === 'rebase';
  const parts = useMemo(() => (text === null ? null : clashParts(text, moving)), [text, moving]);
  if (!content) return <Slow label="Reading both sides" />;
  const file = git.files.find((f) => f.path === path);
  if (!file) return null;
  if (text === null) return <OneOrOther git={git} file={file} />;
  if (!parts) {
    return (
      <Empty
        title="Git's marks don't add up"
        text="Some of the lines with <<<<<<< and >>>>>>> are gone from this file. Finish it in the editor, or take one side whole."
      >
        <Button look="primary" onClick={() => goTo({ path })}>
          Open in the editor
        </Button>
        <Button onClick={() => void settle(path, 'ours')}>Keep my file</Button>
        <Button onClick={() => void settle(path, 'theirs')}>Take theirs</Button>
      </Empty>
    );
  }
  const pieces = clashesIn(parts);
  if (pieces.length === 0) {
    return (
      <OneOrOther
        git={git}
        file={file}
        why="There's nothing left to choose in this file. If it looks right to you, say so."
      />
    );
  }
  const left = pieces.filter((p) => settled[p.index] === undefined).length;
  /** The button that was pressed is gone. On to the next place, or to the button that writes the file. */
  const goOn = () =>
    requestAnimationFrame(() => {
      const next = scroller.current?.querySelector<HTMLElement>('[data-left]');
      next?.scrollIntoView?.({ block: 'nearest' });
      const button =
        next?.querySelector('button') ?? tally.current?.querySelector<HTMLElement>('[data-write]');
      button?.focus({ preventScroll: true });
    });
  const answer = (index: number, how: Settled | undefined) => {
    setSettled(({ [index]: _, ...rest }) => (how === undefined ? rest : { ...rest, [index]: how }));
    if (how !== undefined) goOn();
  };
  const every = (how: Settled) => {
    setSettled(Object.fromEntries(pieces.map((p) => [p.index, settled[p.index] ?? how])));
    goOn();
  };
  const save = async () => {
    const whole = putTogether(parts, settled);
    if (whole === null) return;
    setBusy(true);
    try {
      // What's typed in the editor and not saved yet would be lost under this.
      if (unsavedFiles().includes(path)) {
        await saveFile(path);
        return;
      }
      const result = await api.files.save({ path, text: whole, baseHash: content.hash });
      if (result.ok) await settle(path, 'by-hand');
      else setContent(await api.files.read(path));
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  const mine = git.branch ? `on ${git.branch}` : 'in your commits';
  const [first] = pieces;
  // Without a merge or a move it can only come from the shelf.
  const theirs =
    git.middle?.of === 'revert'
      ? 'before that commit'
      : git.middle
        ? (git.middle.theirs ?? (first?.there || 'the other side'))
        : 'the shelf';
  return (
    <>
      <p className={css.says}>
        {pieces.length === 1 ? 'One place has' : `${pieces.length} places have`} two versions: the one {mine},
        and the one from {theirs}. Choose what stays. The file is written when{' '}
        {pieces.length === 1 ? 'it is' : 'all are'} settled.
      </p>
      <div ref={tally} className={css.tally}>
        <span role="status">
          {left === 0 ? 'Everything here is settled.' : `${many(left, 'place')} left`}
        </span>
        {left > 0 && pieces.length > 1 && (
          <>
            <Button look="quiet" onClick={() => every('ours')}>
              Mine for the rest
            </Button>
            <Button look="quiet" onClick={() => every('theirs')}>
              Theirs for the rest
            </Button>
          </>
        )}
        <Button look="primary" data-write="" disabled={left > 0 || busy} onClick={() => void save()}>
          Write the file
        </Button>
      </div>
      <div ref={scroller} className={css.scroller}>
        {parts.map((part, i) =>
          part.kind === 'same' ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text never move
            <Same key={`same-${i}`} lines={part.lines} first={i === 0} last={i === parts.length - 1} />
          ) : (
            <Choose
              key={`piece-${part.index}`}
              piece={part}
              of={pieces.length}
              mine={mine}
              theirs={theirs}
              how={settled[part.index]}
              onSettle={(how) => answer(part.index, how)}
            />
          ),
        )}
      </div>
    </>
  );
}

function Same({ lines, first, last }: { lines: string[]; first: boolean; last: boolean }) {
  // A line or two isn't worth hiding.
  const short = lines.length <= AROUND * (first || last ? 1 : 2) + 2;
  const top = short ? lines : first ? [] : lines.slice(0, AROUND);
  const bottom = short || last ? [] : lines.slice(-AROUND);
  const hidden = lines.length - top.length - bottom.length;
  return (
    <pre className={css.same}>
      {top.join('\n')}
      {top.length > 0 && '\n'}
      {hidden > 0 && <i className={css.fold}>{`${many(hidden, 'line')} that both have\n`}</i>}
      {bottom.join('\n')}
    </pre>
  );
}
function Code({ lines }: { lines: string[] }) {
  return (
    <pre className={`selectable ${css.code}`}>
      {lines.length > 0 ? lines.join('\n') : <i>nothing here</i>}
    </pre>
  );
}

function Choose({
  piece,
  of,
  mine,
  theirs,
  how,
  onSettle,
}: {
  piece: Piece;
  of: number;
  mine: string;
  theirs: string;
  how: Settled | undefined;
  onSettle: (how: Settled | undefined) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const label = of === 1 ? 'The place to settle' : `Place ${piece.index + 1} of ${of}`;
  if (draft !== null) {
    return (
      <section className={css.piece} aria-label={label}>
        <header className={css.sideHead}>
          <span>
            <b>Write what should be here</b>
          </span>
          <Button look="quiet" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              onSettle({ text: draft });
              setDraft(null);
            }}
          >
            Use this
          </Button>
        </header>
        <textarea
          className={`code ${css.write}`}
          // biome-ignore lint/a11y/noAutofocus: it was asked for a moment ago
          autoFocus
          spellCheck={false}
          aria-label="Lines to use instead"
          rows={Math.min(18, Math.max(5, draft.split('\n').length + 1))}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      </section>
    );
  }
  const write = () => setDraft(linesFor(piece, how ?? 'both').join('\n'));
  if (how !== undefined) {
    const words =
      how === 'ours'
        ? 'Yours stays'
        : how === 'theirs'
          ? `The one from ${theirs} stays`
          : how === 'both'
            ? 'Both stay'
            : 'What you wrote';
    return (
      <section className={`${css.piece} ${css.result}`} aria-label={`${label}: ${words}`}>
        <header className={css.sideHead}>
          <span>
            <b>{words}</b>
          </span>
          <Button look="quiet" onClick={write}>
            Change it
          </Button>
          <Button look="quiet" onClick={() => onSettle(undefined)}>
            Choose again
          </Button>
        </header>
        <Code lines={linesFor(piece, how)} />
      </section>
    );
  }
  return (
    <section className={css.piece} aria-label={label} data-left="">
      <div className={css.sides}>
        <div className={css.sideBox}>
          <header className={css.sideHead}>
            <span>
              <b>Yours</b> {mine}
            </span>
            <Button onClick={() => onSettle('ours')}>Keep yours</Button>
          </header>
          <Code lines={piece.ours} />
        </div>
        <div className={css.sideBox}>
          <header className={css.sideHead}>
            <span>
              <b>Theirs</b> from {theirs}
            </span>
            <Button onClick={() => onSettle('theirs')}>Keep theirs</Button>
          </header>
          <Code lines={piece.theirs} />
        </div>
      </div>
      <div className={css.also}>
        <Button look="quiet" onClick={() => onSettle('both')}>
          Keep both, yours first
        </Button>
        <Button look="quiet" onClick={write}>
          Write it yourself
        </Button>
      </div>
    </section>
  );
}
