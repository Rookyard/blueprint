/** Everything the card says. The same inside for the floating card and for the code editor's. */
import { ChatCircle, NotePencil, TreeStructure } from '@phosphor-icons/react';
import { Tooltip } from 'radix-ui';
import type { ProjectPath, SymbolId, SymbolNode } from '../../../../shared';
import { baseName, folderOf, nameOfSymbol, pathOfSymbol } from '../../../../shared';
import { useGraph } from '../../../state/graph';
import { useNotesFor } from '../../../state/notes';
import { Button, IconButton, Plain, When, Who } from '../../../ui';
import { goTo } from '../../../workspace/store';
import { askAgent } from '../../chat/public';
import type { AboutTarget } from '../hover/controller';
import { NoteSheet } from '../sheet/NoteSheet';
import { writeNote } from '../write/open';
import css from './AboutBody.module.css';
import { endsOf, fileEnds, insideOf, kindColor, kindWord, membersOf } from './facts';
import { useLastChange } from './useLastChange';
import { Wiring } from './Wiring';

/** More than this and the card stops being a glance. The rest is one click away. */
const NOTES = 2;

export interface AboutBodyProps {
  target: AboutTarget;
  notes?: boolean;
  /** The person went somewhere from here. */
  onLeave?: () => void;
}
export function AboutBody({ target, notes = true, onLeave = () => {} }: AboutBodyProps) {
  return (
    <Tooltip.Provider delayDuration={450} skipDelayDuration={250}>
      <article className={css.body}>
        {'symbolId' in target && target.symbolId.includes('#') ? (
          <AboutSymbol id={target.symbolId} notes={notes} onLeave={onLeave} />
        ) : (
          <AboutFile
            path={'symbolId' in target ? target.symbolId : target.path}
            notes={notes}
            onLeave={onLeave}
          />
        )}
      </article>
    </Tooltip.Provider>
  );
}

function AboutSymbol({ id, notes, onLeave }: { id: SymbolId; notes: boolean; onLeave: () => void }) {
  const graph = useGraph((s) => s.graph);
  const into = useGraph((s) => s.into.get(id));
  const out = useGraph((s) => s.out.get(id));
  const symbol = graph.symbols[id];
  const path = symbol?.path ?? pathOfSymbol(id);
  const name = symbol ? id.slice(id.indexOf('#') + 1).replace(/~\d+$/, '') : nameOfSymbol(id);
  if (!symbol) {
    return (
      <>
        <Band name={name} kind="value" />
        <p className={css.gone}>
          {graph.status !== 'ready'
            ? 'Still reading the project. This will fill in on its own.'
            : 'This was here before, but the code changed since.'}
        </p>
        <Notes target={{ symbolId: id }} onLeave={onLeave} />
        <LastChange path={path} symbolId={id} onLeave={onLeave} />
      </>
    );
  }
  const usedBy = endsOf(graph, into, 'from', path);
  const uses = endsOf(graph, out, 'to', path);
  const isType = symbol.kind === 'type';
  const members = membersOf(graph, symbol);
  return (
    <>
      <Band name={name} kind={symbol.kind}>
        <Actions target={{ symbolId: id }} name={name} onLeave={onLeave} />
      </Band>
      <div className={css.intro}>
        {symbol.params.length + (symbol.returns ? 1 : 0) > 0 && <Signature symbol={symbol} />}
        {symbol.doc && (
          <p>
            <Plain text={symbol.doc} />
          </p>
        )}
        <button
          type="button"
          className={css.place}
          onClick={(e) => {
            goTo({ symbolId: id }, { beside: e.ctrlKey || e.metaKey });
            onLeave();
          }}
        >
          {kindWord[symbol.kind]} in {path}, line {symbol.nameRange.start.line}
        </button>
      </div>
      {members.length > 0 && <Inside symbols={members} onLeave={onLeave} />}
      {!(isType && usedBy.length + uses.length === 0) && (
        <Wiring name={name} kind={symbol.kind} usedBy={usedBy} uses={uses} onGo={onLeave} />
      )}
      {notes && <Notes target={{ symbolId: id }} onLeave={onLeave} />}
      <LastChange path={path} symbolId={id} onLeave={onLeave} />
    </>
  );
}

function AboutFile({ path, notes, onLeave }: { path: ProjectPath; notes: boolean; onLeave: () => void }) {
  const graph = useGraph((s) => s.graph);
  const file = graph.files[path];
  const folder = folderOf(path);
  const inside = insideOf(graph, path);
  const { usedBy, uses } = fileEnds(graph, path);
  const lines = file ? `${file.lines} ${file.lines === 1 ? 'line' : 'lines'}` : null;
  return (
    <>
      <Band name={baseName(path)} kind="file">
        <Actions target={{ path }} name={baseName(path)} inBlueprint={Boolean(file)} onLeave={onLeave} />
      </Band>
      <div className={css.intro}>
        <button
          type="button"
          className={css.place}
          onClick={(e) => {
            goTo({ path }, { beside: e.ctrlKey || e.metaKey });
            onLeave();
          }}
        >
          {[folder ? `In ${folder}` : 'At the top of the project', lines].filter(Boolean).join(', ')}
        </button>
        {file?.problem && <p className={css.problem}>{file.problem}</p>}
      </div>
      {inside.length > 0 && <Inside symbols={inside} onLeave={onLeave} />}
      {file && (
        <Wiring
          name={baseName(path)}
          kind="file"
          usedBy={usedBy}
          uses={uses}
          words={{
            usedBy: 'Imported by',
            uses: 'Imports',
            nothingIn: 'Nothing imports it',
            nothingOut: 'No project files',
          }}
          onGo={onLeave}
        />
      )}
      {notes && <Notes target={{ path }} onLeave={onLeave} />}
      <LastChange path={path} onLeave={onLeave} />
    </>
  );
}

function Band({
  name,
  kind,
  children,
}: {
  name: string;
  kind: keyof typeof kindColor;
  children?: React.ReactNode;
}) {
  return (
    <header className={css.band} style={{ background: kindColor[kind] }}>
      <h3 className="code selectable">{name}</h3>
      {children}
    </header>
  );
}

function Actions({
  target,
  name,
  inBlueprint = true,
  onLeave,
}: {
  target: AboutTarget;
  name: string;
  inBlueprint?: boolean;
  onLeave: () => void;
}) {
  const run = (work: () => void) => () => {
    onLeave();
    work();
  };
  return (
    <div className={css.actions}>
      <IconButton
        icon={ChatCircle}
        size="s"
        label="Ask an agent to explain this"
        onClick={run(() =>
          askAgent({
            text: `Explain what ${name} does, why it's written this way, and what would break if it changed.`,
            attach: [
              'symbolId' in target
                ? { kind: 'symbol', symbolId: target.symbolId }
                : { kind: 'file', path: target.path },
            ],
          }),
        )}
      />
      {inBlueprint && (
        <IconButton
          icon={TreeStructure}
          size="s"
          label="Show in the blueprint"
          onClick={run(() => goTo({ blueprint: 'symbolId' in target ? target.symbolId : target.path }))}
        />
      )}
      <IconButton icon={NotePencil} size="s" label="Write a note" onClick={run(() => writeNote(target))} />
    </div>
  );
}

/** The signature with its parts colored like code, written out from what the blueprint knows. */
function Signature({ symbol }: { symbol: SymbolNode }) {
  return (
    <p className={`${css.signature} code selectable`}>
      <span className={css.fn}>{symbol.name}</span>(
      {symbol.params.map((p, i) => (
        <span key={p.name}>
          {i > 0 && ', '}
          <span className={css.param}>
            {p.name}
            {p.optional && '?'}
            {p.type && (
              <>
                : <span className={css.type}>{p.type}</span>
              </>
            )}
          </span>
        </span>
      ))}
      )
      {symbol.returns && (
        <>
          : <span className={css.type}>{symbol.returns}</span>
        </>
      )}
    </p>
  );
}

function Inside({ symbols, onLeave }: { symbols: SymbolNode[]; onLeave: () => void }) {
  return (
    <section className={css.inside} aria-label={`Inside, ${symbols.length}`}>
      <h4>
        Inside <b>{symbols.length}</b>
      </h4>
      <ul>
        {symbols.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              aria-label={`${s.name}, ${kindWord[s.kind].toLowerCase()}`}
              onClick={(e) => {
                goTo({ symbolId: s.id }, { beside: e.ctrlKey || e.metaKey });
                onLeave();
              }}
            >
              <span className={css.pin} style={{ background: kindColor[s.kind] }} />
              <span className="code">{s.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Notes({ target, onLeave }: { target: AboutTarget; onLeave: () => void }) {
  const all = useNotesFor(target);
  // What still matters comes before what's done.
  const notes = [...all].sort((a, b) => Number(a.done) - Number(b.done));
  if (notes.length === 0) return null;
  return (
    <section className={css.notes} aria-label={`Notes ${notes.length}`}>
      {notes.slice(0, NOTES).map((note) => (
        <NoteSheet key={note.id} note={note} small showName={'path' in target} onLeave={onLeave} />
      ))}
      {notes.length > NOTES && (
        <Button
          look="quiet"
          className={css.allNotes}
          onClick={() => {
            onLeave();
            goTo({ noteId: notes[NOTES]?.id ?? '' });
          }}
        >
          {notes.length - NOTES} more {notes.length - NOTES === 1 ? 'note' : 'notes'}
        </Button>
      )}
    </section>
  );
}

/** The corner of a drawing that says who changed it last, and when. */
function LastChange({
  path,
  symbolId,
  onLeave,
}: {
  path: ProjectPath;
  symbolId?: SymbolId;
  onLeave: () => void;
}) {
  const last = useLastChange(path, symbolId);
  if (last === undefined) return <footer className={css.still}>Looking for the last change</footer>;
  if (last === null) {
    return <footer className={css.still}>No changes since the project was first opened here</footer>;
  }
  const { moment, about } = last;
  return (
    <footer>
      <button
        type="button"
        className={css.change}
        onClick={() => {
          onLeave();
          goTo({ momentId: moment.id, path, symbolId });
        }}
      >
        <span className={css.what}>
          <small>{about === 'file' && symbolId ? 'Last change in this file' : 'Last change'}</small>
          <span>{moment.label ?? moment.title}</span>
        </span>
        <Who actor={moment.actor} />
        <When at={moment.at} />
      </button>
    </footer>
  );
}
