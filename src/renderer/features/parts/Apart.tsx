/** "Take it apart": long code as an exploded drawing you can put back together. */
import {
  ArrowsInLineVertical,
  ArrowsOutLineVertical,
  ChatCircle,
  TreeStructure,
} from '@phosphor-icons/react';
import { type DragEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { folderOf, type SymbolId } from '../../../shared';
import { api } from '../../api';
import { useMotion } from '../../app/motion';
import { useGraph } from '../../state/graph';
import { Button, Choice, cx, Empty, IconButton, Plain, toastError, Working } from '../../ui';
import type { ViewProps } from '../../workspace/registry';
import { goTo } from '../../workspace/store';
import { CodeBox } from '../editor/public';
import { About } from '../notes/public';
import { boxColor, kindWord } from './kinds';
import css from './Parts.module.css';
import { askAgent, PieceTree, useDragged } from './Pieces';
import { Slices, type Spots, settle, spotsIn } from './Slices';
import { inOrder, linesOf, wholeLines } from './slicing';
import { useParts } from './use-parts';

export interface PartsParams {
  symbolId: SymbolId;
}
type Mode = 'together' | 'opening' | 'apart' | 'closing';
/** Longer code than this changes at once: thousands of moving lines would stutter. */
const MOST_LINES = 600;

export function Apart({ params, visible }: ViewProps<PartsParams>) {
  const { subject, parts, state } = useParts(params.symbolId);
  const reading = useGraph((s) => s.graph.status !== 'ready');
  const { calm } = useMotion();
  const [mode, setMode] = useState<Mode>('apart');
  const [text, setText] = useState('');
  const [folding, setFolding] = useState<'shape' | 'all'>('shape');
  const [round, setRound] = useState(0);
  const spots = useRef<Spots>(new Map());
  const settling = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  useLayoutEffect(() => {
    if (mode !== 'apart' || !settling.current) return;
    settling.current = false;
    settle(body.current, spots.current);
  }, [mode]);

  const lines = subject ? subject.range.end.line - subject.range.start.line + 1 : 0;
  const plays = !calm && visible && lines <= MOST_LINES && parts.length > 1;
  const change = async (to: 'together' | 'apart') => {
    if (!subject || mode === 'opening' || mode === 'closing') return;
    if (!plays) return setMode(to);
    const file = await api.files.read(subject.path);
    setText(file.text ?? '');
    spots.current = spotsIn(body.current);
    setMode(to === 'apart' ? 'opening' : 'closing');
  };

  // The first time it opens, the code comes apart in front of the person.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the parts are here
  useEffect(() => {
    if (started.current || state !== 'ready' || !subject) return;
    started.current = true;
    if (!plays) return;
    api.files.read(subject.path).then((file) => {
      setText(file.text ?? '');
      setMode('opening');
    }, toastError);
  }, [state, subject]);

  if (!subject) {
    // A tab from last time is here before the project has been read.
    if (reading) {
      return (
        <div className={css.wait}>
          <Working kind="read" label="Reading the project" />
        </div>
      );
    }
    if (state === 'reading') return null;
    return (
      <Empty
        title="This isn’t in the project anymore"
        text="It was renamed, moved or removed. The timeline still has it."
      />
    );
  }
  const { symbol } = subject;
  const apart = mode === 'apart' || mode === 'opening';
  const ready = state === 'ready';
  const ordered = inOrder(subject, parts);
  return (
    <div className={css.view}>
      <header className={css.top}>
        <div className={css.title}>
          <h2>
            <span className={css.titleKind} style={{ background: boxColor(subject.kind) }} />
            <span className="code">{subject.name}</span>
          </h2>
          <button
            type="button"
            className={css.link}
            title={`${kindWord[subject.kind]} in ${subject.path}`}
            onClick={() => goTo({ symbolId: subject.id })}
          >
            {subject.kind === 'file' ? folderOf(subject.path) : `${subject.path}, ${linesOf(subject.range)}`}
          </button>
        </div>
        <div className={css.tools}>
          {parts.length > 0 && apart && (
            <Button
              look="quiet"
              onClick={() => {
                setFolding((f) => (f === 'all' ? 'shape' : 'all'));
                setRound((r) => r + 1);
              }}
            >
              {folding === 'all' ? 'Fold the parts' : 'Open all parts'}
            </Button>
          )}
          <IconButton
            icon={TreeStructure}
            label="Show it in the blueprint"
            onClick={() => goTo({ blueprint: subject.id })}
          />
          {parts.length > 0 && (
            <Choice
              label="Show the code"
              value={apart ? 'apart' : 'together'}
              onChange={(to) => void change(to).catch(toastError)}
              options={[
                {
                  value: 'together',
                  label: (
                    <span className={css.choice}>
                      <ArrowsInLineVertical size={14} aria-hidden="true" /> Together
                    </span>
                  ),
                },
                {
                  value: 'apart',
                  label: (
                    <span className={css.choice}>
                      <ArrowsOutLineVertical size={14} aria-hidden="true" /> Apart
                    </span>
                  ),
                },
              ]}
            />
          )}
        </div>
      </header>

      <div className={css.scroll}>
        <div ref={body} className={css.sheet} data-mode={mode}>
          {!ready ? (
            state === 'failed' ? (
              <p className={css.none}>
                This file couldn’t be read, so it can’t be taken apart. Here it is whole.
              </p>
            ) : (
              <Working kind="read" label="Finding the parts" />
            )
          ) : mode === 'opening' || mode === 'closing' ? (
            <Slices
              key={mode}
              subject={subject}
              text={text}
              parts={parts}
              way={mode === 'opening' ? 'apart' : 'together'}
              from={spots.current}
              onDone={(found) => {
                spots.current = found;
                settling.current = mode === 'opening';
                setMode(mode === 'opening' ? 'apart' : 'together');
              }}
            />
          ) : mode === 'apart' && parts.length > 0 ? (
            <>
              <About target={symbol ? { symbolId: symbol.id } : { path: subject.path }} side="right">
                <button
                  type="button"
                  className={css.start}
                  style={{ background: boxColor(subject.kind) }}
                  onClick={() => goTo({ symbolId: subject.id })}
                >
                  <span className="code">{symbol?.signature ?? subject.name}</span>
                </button>
              </About>
              {symbol?.doc && (
                <p className={cx('voice', css.doc)}>
                  <Plain text={symbol.doc} />
                </p>
              )}
              <PieceTree key={round} subject={subject} parts={parts} openAll={folding === 'all'} />
              {ordered && <span className={css.finish} aria-hidden="true" />}
            </>
          ) : null}
          {(mode === 'together' || (ready && parts.length === 0) || state === 'failed') && (
            <div className={css.whole}>
              {ready && parts.length === 0 && (
                <p className={css.none}>This is short enough to read as it is.</p>
              )}
              <CodeBox path={subject.path} range={wholeLines(subject.range)} editable fit />
            </div>
          )}
        </div>
      </div>
      <DropHere />
    </div>
  );
}

/** Shows up while a piece is being dragged. Dropping it writes the request, and the person sends it. */
function DropHere() {
  const { part, subject } = useDragged();
  const [over, setOver] = useState(false);
  if (!part || !subject) return null;
  const allow = (e: DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setOver(true);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the same request is in every part's menu
    <div
      className={css.drop}
      data-over={over}
      onDragEnter={allow}
      onDragOver={allow}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        askAgent(part, subject).catch(toastError);
      }}
    >
      <ChatCircle size={18} aria-hidden="true" />
      Drop here to ask an agent to make it its own function
    </div>
  );
}
