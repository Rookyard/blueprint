/** The notes about whatever file is in front, beside the code. */
import { NotePencil } from '@phosphor-icons/react';
import { useMemo } from 'react';
import { baseName } from '../../../../shared';
import { useGraph } from '../../../state/graph';
import { useNotes, useNotesFor } from '../../../state/notes';
import { useSettings } from '../../../state/settings';
import { Button, IconButton } from '../../../ui';
import { openView } from '../../../workspace/store';
import { writeNote } from '../write/open';
import { arrange, linesOf } from './arrange';
import { useFrontPath } from './front';
import { Lines } from './Lines';
import css from './NotesView.module.css';

export function NotesPanel() {
  const path = useFrontPath();
  const notes = useNotesFor(path ? { path } : {});
  const total = useNotes((s) => Object.keys(s.notes).length);
  const graph = useGraph((s) => s.graph);
  const agentsWrite = useSettings((s) => s.agents.notes !== 'off');
  // The panel says which file it is, so the list starts with what's inside.
  const lines = useMemo(() => linesOf(arrange(notes, 'file', graph)).slice(1), [notes, graph]);
  return (
    <section className={css.view} aria-label="Notes on this file">
      <header className={css.panelHead}>
        <h2>{path ? `Notes on ${baseName(path)}` : 'Notes on this file'}</h2>
        {path && <IconButton icon={NotePencil} label="Write a note" onClick={() => writeNote({ path })} />}
      </header>
      {lines.length > 0 ? (
        <Lines key={path} lines={lines} by="file" marked={null} />
      ) : (
        <div className={css.panelEmpty}>
          <p>
            {path
              ? `No notes on this file yet.${agentsWrite ? ' Agents leave one when they build something in it.' : ''}`
              : 'Open a file, and what was written about it shows up here.'}
          </p>
          {total > 0 && <Button onClick={() => openView('notes', {})}>Show all {total} notes</Button>}
        </div>
      )}
    </section>
  );
}
/** For the number on the panel's button. */
export function useNotesOnFront(): number {
  const path = useFrontPath();
  return useNotes((s) =>
    path ? Object.values(s.notes).filter((n) => n.path === path && !(n.kind === 'todo' && n.done)).length : 0,
  );
}
