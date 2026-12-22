/** After a turn: what was built, the notes that came with it, and ways to look closer. */
import { ArrowsOutLineVertical, ClockCounterClockwise, Play } from '@phosphor-icons/react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { AgentSession, Note, SymbolKind } from '../../../shared';
import { baseName } from '../../../shared';
import { api } from '../../api';
import { useGraph } from '../../state/graph';
import { useHistory } from '../../state/history';
import { useNotes } from '../../state/notes';
import { useSettings } from '../../state/settings';
import { Button, IconButton, When } from '../../ui';
import { goTo } from '../../workspace/store';
import { MiniBlueprint } from '../blueprint/public';
import { showSession } from '../chat/public';
import { About } from '../notes/public';
import { takeApart, worthTakingApart } from '../parts/public';
import { replay } from './engine';
import { touchedBoxes } from './locate';
import { boxColor, useAgent } from './scenes';
import type { Step, Turn } from './steps';
import css from './Watch.module.css';
import { count } from './words';

export interface Touched {
  id: string;
  name: string;
  path: string;
  kind: SymbolKind | null;
  change: 'added' | 'changed' | 'removed';
}
const MARK = { added: '+', changed: '~', removed: '−' } as const;
const WORD = { added: 'added', changed: 'changed', removed: 'removed' } as const;

/** Each file from its first version in the turn to its last, so an edit that was taken back isn't listed. */
export async function touchedIn(steps: Step[]): Promise<Touched[]> {
  const files = new Map<string, { before: string | null; after: string }>();
  for (const { path, edit, status } of steps) {
    if (!path || !edit || status !== 'done') continue;
    const first = files.get(path);
    files.set(path, { before: first ? first.before : edit.before, after: edit.after });
  }
  const parse = (path: string, text: string | null) =>
    text ? api.graph.parseText(path, text).catch(() => []) : Promise.resolve([]);
  const lists = await Promise.all(
    [...files].map(async ([path, { before, after }]): Promise<Touched[]> => {
      if (before === after) return [];
      const boxes = touchedBoxes(
        { text: before, boxes: await parse(path, before) },
        { text: after, boxes: await parse(path, after) },
      );
      if (boxes.length === 0) {
        const change = before === null ? 'added' : 'changed';
        return [{ id: path, name: baseName(path), path, kind: null, change }];
      }
      return boxes.map(({ box, change }) => ({ id: box.id, name: box.name, path, kind: box.kind, change }));
    }),
  );
  return lists.flat();
}

const TITLES = {
  done: (name: string) => `${name} is done`,
  stopped: (name: string) => `${name} was stopped`,
  limit: (name: string) => `${name} reached its limit`,
  refused: (name: string) => `${name} chose not to do this`,
  failed: (name: string) => `${name} couldn’t finish`,
};

export function Summary({
  session,
  turn,
  tools,
}: {
  session: AgentSession;
  turn: Turn;
  /** The same buttons as while the agent worked, in the same place. */
  tools?: ReactNode;
}) {
  const agent = useAgent(session.agentId);
  const [touched, setTouched] = useState<Touched[]>([]);
  const moment = useHistory((s) => s.moments.find((m) => m.id === turn.end?.momentId));
  const allNotes = useNotes((s) => s.notes);
  const reach = useSettings((s) => s.watch.reach);
  const symbols = useGraph((s) => s.graph.symbols);
  useEffect(() => {
    let current = true;
    void touchedIn(turn.steps).then((list) => current && setTouched(list));
    return () => {
      current = false;
    };
  }, [turn.steps]);

  const boxes = useMemo<Touched[]>(() => {
    // The timeline knows best what really landed. The edits themselves are the fallback.
    const fromMoment =
      moment?.files.flatMap((f) =>
        f.symbols.map((s) => ({ ...s, path: f.path, kind: symbols[s.id]?.kind ?? null })),
      ) ?? [];
    return touched.length > 0 ? touched : fromMoment;
  }, [moment, touched, symbols]);

  const started = turn.asked?.at ?? turn.steps[0]?.at ?? session.startedAt;
  const notes = useMemo(
    () =>
      Object.values(allNotes)
        .filter(
          (n: Note) =>
            n.author.kind === 'agent' &&
            n.author.sessionId === session.id &&
            n.createdAt >= started &&
            (!turn.end || n.createdAt <= turn.end.at || n.momentId === turn.end.momentId),
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [allNotes, session.id, started, turn.end],
  );

  const worth = (id: string) => {
    const symbol = symbols[id];
    return symbol !== undefined && worthTakingApart(symbol);
  };
  const reason = turn.end?.reason ?? 'done';
  const files = new Set(moment ? moment.files.map((f) => f.path) : boxes.map((b) => b.path)).size;
  // "added 1 box and changed 2"
  const parts = (['added', 'changed', 'removed'] as const)
    .map((change) => ({ change, n: boxes.filter((b) => b.change === change).length }))
    .filter(({ n }) => n > 0)
    .map(({ change, n }, i) => `${WORD[change]} ${i === 0 ? count(n, 'box', 'boxes') : n}`);
  const canReplay = turn.steps.some((s) => s.edit && s.status === 'done' && s.edit.before !== s.edit.after);
  const center = boxes.find((b) => b.change !== 'removed' && symbols[b.id]);
  const marks = Object.fromEntries(boxes.filter((b) => symbols[b.id]).map((b) => [b.id, agent.color]));

  return (
    <div className={css.done} data-map={(center && reach > 0) || undefined}>
      <header className={css.doneHead}>
        <h2>
          <span className={css.dot} style={{ background: agent.color }} />
          {TITLES[reason](agent.name)}
        </h2>
        {turn.end && <When at={turn.end.at} className={css.quietInline} />}
        {tools && <div className={css.headTools}>{tools}</div>}
      </header>
      <div className={css.summary}>
        <div className={css.summaryWords}>
          {turn.asked?.input.text && (
            <p className={`voice ${css.asked}`}>“{firstLine(turn.asked.input.text)}”</p>
          )}
          <p className={css.tally}>
            {parts.length > 0 ? `It ${sayList(parts)} in ${count(files, 'file')}.` : 'No code was changed.'}
            {turn.end?.message && ` ${turn.end.message}`}
          </p>
        </div>

        <div className={css.actions}>
          {canReplay && (
            <Button look="primary" icon={Play} onClick={() => replay(turn.id)}>
              Play it again
            </Button>
          )}
          {turn.end?.momentId ? (
            <Button icon={ClockCounterClockwise} onClick={() => goTo({ momentId: turn.end?.momentId ?? '' })}>
              See it on the timeline
            </Button>
          ) : (
            <Button onClick={() => showSession(session.id)}>Open the conversation</Button>
          )}
        </div>

        {boxes.length > 0 && (
          <section aria-label="Boxes it touched">
            <ul className={css.boxes}>
              {boxes.map((box) => (
                <li key={`${box.id}${box.change}`}>
                  <About target={{ symbolId: box.id }} side="left">
                    <button
                      type="button"
                      disabled={box.change === 'removed'}
                      onClick={() => goTo(box.kind ? { symbolId: box.id } : { path: box.path })}
                    >
                      <span className={css.change} data-change={box.change}>
                        <span aria-hidden="true">{MARK[box.change]}</span>
                        <span className="visually-hidden">{WORD[box.change]}</span>
                      </span>
                      <span className={css.kind} style={{ background: boxColor(box.kind) }} />
                      <span className={`code ${css.boxName}`}>{box.name}</span>
                      {box.kind && <span className={css.boxFile}>{baseName(box.path)}</span>}
                    </button>
                  </About>
                  {box.change !== 'removed' && worth(box.id) && (
                    <IconButton
                      icon={ArrowsOutLineVertical}
                      label={`Take ${box.name} apart`}
                      size="s"
                      onClick={() => takeApart(box.id)}
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {notes.length > 0 && (
          <section className={css.notes}>
            <h3>{count(notes.length, 'note')} for you</h3>
            <ul>
              {notes.map((note) => (
                <li key={note.id}>
                  <button type="button" onClick={() => goTo({ noteId: note.id })}>
                    <span className={`voice ${css.noteTitle}`}>{note.title}</span>
                    {note.body && <span className={`voice ${css.noteBody}`}>{withCode(note.body)}</span>}
                    <span className={css.noteAbout}>
                      {note.symbolName ? (
                        <span className="code">{note.symbolName}</span>
                      ) : (
                        baseName(note.path)
                      )}
                      {' · '}
                      <When at={note.createdAt} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {/* Beside the words and never under them, where only a strip of it would show. */}
      {center && reach > 0 && (
        <section className={css.around} aria-label="Where it landed in the blueprint">
          <MiniBlueprint
            center={center.id}
            reach={reach}
            marks={marks}
            onPick={(symbolId) => goTo({ symbolId })}
          />
        </section>
      )}
    </div>
  );
}

const firstLine = (text: string) => {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > 140 ? `${line.slice(0, 139).trimEnd()}…` : line;
};
const sayList = (parts: string[]) =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
/** Shows `names` as code. The Notes view does the rest of the Markdown. */
const withCode = (text: string) =>
  // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text never move
  text.split('`').map((piece, i) => (i % 2 ? <code key={i}>{piece}</code> : piece));
