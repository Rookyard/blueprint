/** One note, on its own piece of tracing paper, held down by a bit of tape in its writer's color. */
import { useState } from 'react';
import type { Note } from '../../../../shared';
import { nameOfSymbol } from '../../../../shared';
import { useActor, When } from '../../../ui';
import { goTo } from '../../../workspace/store';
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
export function NoteSheet({ note, small, showName, onLeave }: NoteSheetProps) {
  const { name, color } = useActor(note.author);
  const [whole, setWhole] = useState(false);
  const { first, more } = excerpt(note.body);
  const text = small && !whole ? first : note.body;
  return (
    <article className={css.sheet} data-small={small && !whole} data-done={note.done}>
      <span className={css.tape} style={{ background: color }} aria-hidden="true" />
      <header className={css.head}>
        <h4 className="voice">
          <button
            type="button"
            onClick={() => {
              onLeave?.();
              goTo({ noteId: note.id });
            }}
          >
            {note.title}
          </button>
        </h4>
        <span className={css.kind} data-kind={note.kind}>
          {note.kind === 'todo' && note.done ? 'Done' : kindLabel(note.kind)}
        </span>
      </header>
      {text && (
        <div className={`${css.text} voice selectable`}>
          <Markdown text={text} near={note.path} />
        </div>
      )}
      <footer className={css.foot}>
        <span className={css.who}>
          {name}
          <span className="visually-hidden">, </span>
        </span>
        <When at={note.createdAt} />
        {showName && note.symbolId && (
          <span className={css.on}>
            on <span className="code">{nameOfSymbol(note.symbolId)}</span>
          </span>
        )}
        {note.state === 'older' && <span className={css.older}>The code changed since</span>}
        {small && more && !whole && (
          <button type="button" className={css.more} onClick={() => setWhole(true)}>
            Read on
          </button>
        )}
      </footer>
    </article>
  );
}
