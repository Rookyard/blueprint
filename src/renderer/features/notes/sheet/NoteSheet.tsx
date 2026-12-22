/** One note, on its own piece of tracing paper, held down by a bit of tape in its writer's color. */
import { Note as NoteIcon } from '@phosphor-icons/react';
import type { Note } from '../../../../shared';
import { nameOfSymbol } from '../../../../shared';
import { useActor, When } from '../../../ui';
import { goTo } from '../../../workspace/store';
import { kindLabel } from './kinds';
import { Markdown } from './Markdown';
import css from './NoteSheet.module.css';

export interface NoteSheetProps {
  note: Note;
  /** In the hover card: a few lines, and pressing the title opens the whole thing. */
  small?: boolean;
  /** Say which function it's about. */
  showName?: boolean;
  onLeave?: () => void;
}
export function NoteSheet({ note, small, showName, onLeave }: NoteSheetProps) {
  const { name, color } = useActor(note.author);
  return (
    <article className={css.sheet} data-small={small} data-state={note.state} data-done={note.done}>
      <span className={css.tape} style={{ background: color }} aria-hidden="true" />
      <header className={css.head}>
        <span className={css.kind} data-kind={note.kind}>
          {kindLabel(note.kind)}
        </span>
        {showName && note.symbolId && <span className="code">{nameOfSymbol(note.symbolId)}</span>}
        {note.state === 'older' && <span className={css.older}>The code changed since</span>}
      </header>
      <h4 className={`${css.title} voice`}>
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
      {note.body && (
        <div className={`${css.text} voice selectable`}>
          <Markdown text={note.body} near={note.path} />
        </div>
      )}
      <footer className={css.foot}>
        <NoteIcon size={13} aria-hidden="true" />
        <span>{name}</span>
        <When at={note.createdAt} />
      </footer>
    </article>
  );
}
