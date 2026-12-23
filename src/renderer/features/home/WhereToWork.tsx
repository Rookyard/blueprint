/** "Chat with your agents" before there is any project: agents need a folder to work in. */
import { CaretRight, FolderOpen, type Icon, Plus, Toolbox } from '@phosphor-icons/react';
import { useProject } from '../../state/project';
import { Button, Dialog } from '../../ui';
import { newProject } from '../new-project/public';
import css from './Dialogs.module.css';
import { type Arrival, closeDialog, openPractice, pickAndOpen, useProjects } from './projects';

export function WhereToWork({ arrival }: { arrival: Arrival }) {
  const busy = useProjects((s) => s.opening !== null);
  const preview = useProject((s) => s.app.isPreview);
  const ways: Array<{ icon: Icon; title: string; text: string; run: () => void }> = [
    {
      icon: Toolbox,
      title: 'The practice project',
      text: 'A small tea timer to try things on. You get your own copy, so change anything you like.',
      run: () => void openPractice(arrival),
    },
    {
      icon: FolderOpen,
      title: 'A folder you already have',
      text: 'Code, notes, a website: whatever is in there, agents can read it and change it.',
      run: () => void pickAndOpen(arrival),
    },
    {
      icon: Plus,
      title: 'Something new',
      text: 'A name, a place and a language. Start empty, or on a small program that runs.',
      run: () => {
        closeDialog();
        newProject(arrival);
      },
    },
  ];
  return (
    <Dialog
      open
      onClose={closeDialog}
      title="Where should your agents work?"
      art="agent"
      text="They need a project: one folder with everything that belongs together."
      actions={
        <Button look="quiet" onClick={closeDialog}>
          Cancel
        </Button>
      }
    >
      <ul className={css.ways}>
        {ways
          .filter((way) => !preview || way.icon !== FolderOpen)
          .map(({ icon: Glyph, title, text, run }) => (
            <li key={title}>
              <button type="button" className={css.way} disabled={busy} onClick={run}>
                <Glyph size={20} aria-hidden="true" />
                <span>
                  <strong>{title}</strong>
                  <span>{text}</span>
                </span>
                <CaretRight size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
      </ul>
    </Dialog>
  );
}
