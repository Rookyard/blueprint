/** One note, on its own piece of tracing paper, held down by a bit of tape in its writer's color. */
import { ArrowBendDownRight, ChatCircle, PencilSimple, Trash } from '@phosphor-icons/react';
import { type KeyboardEvent, useState } from 'react';
import type { Note, NoteReply, SymbolId } from '../../../../shared';
import { symbolId as makeSymbolId, nameOfSymbol } from '../../../../shared';
import { api } from '../../../api';
import { Button, IconButton, toastError, useActor, When } from '../../../ui';
import { goTo } from '../../../workspace/store';
import { askAgent, SaidIn } from '../../chat/public';
import { attachNote, editNote } from '../write/open';
import { removeNote, stillRight, tick } from './actions';
import { excerpt } from './excerpt';
import { kindLabel } from './kinds';
import { Markdown } from './Markdown';
import css from './NoteSheet.module.css';

export interface NoteSheetProps {
  note: Note;
  /** In the hover card: the first lines, and the rest on request. */
  small?: boolean;
  /** Say which function it's about. */
  showName?: boolean;
  onLeave?: () => void;
}
/** The change this was written with, at the function it's about. Back then it had its first name. */
const changeOf = ({ momentId = '', path, symbolName }: Note) => ({
  momentId,
  path,
  ...(symbolName ? { symbolId: makeSymbolId(path, symbolName) } : {}),
});
export function NoteSheet({ note, small = false, showName, onLeave }: NoteSheetProps) {
  const { name, color } = useActor(note.author);
  const [whole, setWhole] = useState(false);
  const [replying, setReplying] = useState(false);
  const { first, more } = excerpt(note.body);
  const text = small && !whole ? first : note.body;
  const replies = note.replies ?? [];
  const edited = Date.parse(note.updatedAt) - Date.parse(note.createdAt) > 60_000;
  const todo = note.kind === 'todo';
  return (
    <article className={css.sheet} data-small={small && !whole} data-done={todo && note.done}>
      <span className={css.tape} style={{ background: color }} aria-hidden="true" />
      <header className={css.head}>
        {todo && (
          <input
            type="checkbox"
            className={css.tick}
            aria-label={`Done: ${note.title}`}
            checked={note.done}
            onChange={(e) => void tick(note, e.target.checked)}
          />
        )}
        <h4 className="voice selectable">
          {small ? (
            <button
              type="button"
              onClick={() => {
                onLeave?.();
                goTo({ noteId: note.id });
              }}
            >
              {note.title}
            </button>
          ) : (
            note.title
          )}
        </h4>
        <span className={css.kind} data-kind={note.kind}>
          {todo && note.done ? 'Done' : kindLabel(note.kind)}
        </span>
        {!small && <SheetActions note={note} onReply={() => setReplying(true)} />}
      </header>
      {text && !(todo && note.done && !small) && (
        <div className={`${css.text} voice selectable`}>
          <Markdown text={text} near={note.path} />
        </div>
      )}
      <footer className={css.foot}>
        <span className={css.who}>
          <SaidIn actor={note.author} onLeave={onLeave}>
            {name}
          </SaidIn>
          <span className="visually-hidden">, </span>
        </span>
        <When at={note.createdAt} />
        {!small && edited && (
          <span className={css.quiet}>
            edited <When at={note.updatedAt} />
          </span>
        )}
        {showName && note.symbolId && (
          <span className={css.quiet}>
            on{' '}
            {note.state === 'lost' ? (
              <span className="code">{nameOfSymbol(note.symbolId)}</span>
            ) : (
              <button
                type="button"
                className="code"
                onClick={() => {
                  onLeave?.();
                  goTo({ symbolId: note.symbolId as SymbolId });
                }}
              >
                {nameOfSymbol(note.symbolId)}
              </button>
            )}
          </span>
        )}
        {!small && note.momentId && (
          <button type="button" onClick={() => goTo(changeOf(note))}>
            See the change
          </button>
        )}
        {small && replies.length > 0 && (
          <span className={css.quiet}>{replies.length === 1 ? '1 reply' : `${replies.length} replies`}</span>
        )}
        {small && more && !whole && (
          <button type="button" className={css.end} onClick={() => setWhole(true)}>
            Read on
          </button>
        )}
      </footer>
      {note.state === 'older' && (
        <p className={css.older}>
          The code changed since this was written.
          {!small && (
            <button type="button" onClick={() => void stillRight(note)}>
              It's still right
            </button>
          )}
        </p>
      )}
      {note.state === 'lost' && !small && (
        <p className={css.older}>
          What this was about isn't in the code anymore.
          <button type="button" onClick={() => attachNote(note)}>
            Attach it again
          </button>
        </p>
      )}
      {!small && (replies.length > 0 || replying) && (
        <ul className={css.replies}>
          {replies.map((reply) => (
            <Reply key={reply.id} reply={reply} near={note.path} />
          ))}
          {replying && (
            <li>
              <ReplyForm note={note} onDone={() => setReplying(false)} />
            </li>
          )}
        </ul>
      )}
    </article>
  );
}

function SheetActions({ note, onReply }: { note: Note; onReply: () => void }) {
  const about = note.symbolId ? nameOfSymbol(note.symbolId) : note.path;
  return (
    <div className={css.actions}>
      <IconButton icon={ArrowBendDownRight} size="s" label="Reply" onClick={onReply} />
      <IconButton
        icon={ChatCircle}
        size="s"
        label="Ask an agent about this"
        onClick={() =>
          askAgent({
            text:
              note.state === 'older'
                ? `This note about ${about} was written before the code changed: “${note.title}”. Check whether it's still right, and write a new one if it isn't.`
                : `About this note on ${about}: “${note.title}”.\n\n`,
            attach:
              note.state === 'lost'
                ? []
                : [
                    note.symbolId
                      ? { kind: 'symbol', symbolId: note.symbolId }
                      : { kind: 'file', path: note.path },
                  ],
          })
        }
      />
      <IconButton icon={PencilSimple} size="s" label="Edit" onClick={() => editNote(note)} />
      <IconButton icon={Trash} size="s" label="Remove" onClick={() => void removeNote(note)} />
    </div>
  );
}

function Reply({ reply, near }: { reply: NoteReply; near: string }) {
  const { name, color } = useActor(reply.author);
  return (
    <li>
      <div className={`${css.text} voice selectable`}>
        <Markdown text={reply.body} near={near} />
      </div>
      <footer className={css.foot}>
        <span className={css.dab} style={{ background: color }} aria-hidden="true" />
        <span className={css.who}>
          {name}
          <span className="visually-hidden">, </span>
        </span>
        <When at={reply.at} />
      </footer>
    </li>
  );
}

function ReplyForm({ note, onDone }: { note: Note; onDone: () => void }) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const send = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    try {
      await api.notes.reply(note.id, text);
      onDone();
    } catch (error) {
      setSaving(false);
      toastError(error);
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      void send();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      onDone();
    }
  };
  return (
    <div className={css.reply}>
      <textarea
        className="voice"
        aria-label={`Reply to ${note.title}`}
        placeholder="Write a reply"
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        // biome-ignore lint/a11y/noAutofocus: the person just pressed Reply
        autoFocus
      />
      <Button look="quiet" onClick={onDone}>
        Cancel
      </Button>
      <Button onClick={() => void send()} disabled={!text.trim() || saving}>
        Reply
      </Button>
    </div>
  );
}
