/** Every project the app remembers, in a plain list: for the keyboard, and for more than fit in town. */
import { DotsThree, FolderOpen, MagnifyingGlass, Plus, PushPin } from '@phosphor-icons/react';
import { type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { sayFolder, useProject } from '../../state/project';
import { Button, Dialog, IconButton, Menu, TextField } from '../../ui';
import { isDelete } from '../../workspace/keys';
import { newProject } from '../new-project/public';
import css from './Dialogs.module.css';
import {
  type Arrival,
  closeDialog,
  openRecent,
  pickAndOpen,
  setPinned,
  takeOff,
  useProjects,
} from './projects';
import { TinyHouse } from './TinyHouse';
import { menuFor, whatHappened } from './Town';
import { lastOpened } from './when';

/** Fewer than this and you'd find it faster by looking. */
const SEARCH_FROM = 8;

export function ProjectList({ arrival }: { arrival: Arrival }) {
  const recent = useProject((s) => s.recent);
  const current = useProject((s) => s.current?.id);
  const busy = useProjects((s) => s.opening !== null);
  const [text, setText] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return recent.filter((p) => {
      const all = `${p.name} ${p.root} ${sayFolder(p.root)}`.toLowerCase();
      return words.every((word) => all.includes(word));
    });
  }, [recent, text]);

  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])];
  const move = (event: KeyboardEvent) => {
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (to === undefined) return;
    if (at === -1 && event.key !== 'ArrowDown') return;
    event.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, to))]?.focus();
  };

  return (
    <Dialog
      open
      onClose={closeDialog}
      title="Your projects"
      art="town"
      className={css.wide}
      actions={
        <>
          <Button
            icon={Plus}
            onClick={() => {
              closeDialog();
              newProject(arrival);
            }}
          >
            New project
          </Button>
          <Button icon={FolderOpen} onClick={() => void pickAndOpen(arrival)}>
            Open a folder
          </Button>
        </>
      }
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only add to Tab here */}
      <div className={css.listArea} onKeyDown={move}>
        {recent.length >= SEARCH_FROM && (
          <div className={css.search}>
            <MagnifyingGlass size={15} aria-hidden="true" />
            <TextField
              label="Find a project"
              quietLabel
              placeholder="Find a project"
              value={text}
              autoFocus
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                const only = shown[0];
                if (e.key === 'Enter' && only) void openRecent(only, arrival);
              }}
            />
          </div>
        )}
        <ul ref={list} className={css.rows}>
          {shown.map((project) => (
            <li key={project.id} className={css.row} data-gone={!project.exists || undefined}>
              <button
                type="button"
                data-row
                className={css.main}
                disabled={busy}
                onClick={() => void openRecent(project, arrival)}
                onKeyDown={(e) => {
                  if (!isDelete(e)) return;
                  const all = rows();
                  const next = all[all.indexOf(e.currentTarget) + 1] ?? all.at(-2);
                  void takeOff(project).then(() => next?.focus());
                }}
              >
                <TinyHouse project={project} />
                <span className={css.what}>
                  <strong>{project.name}</strong>
                  <span>{sayFolder(project.root)}</span>
                </span>
                <span className={css.when}>
                  {project.id === current
                    ? 'Open now'
                    : project.exists
                      ? lastOpened(project.lastOpenedAt)
                      : whatHappened(project)}
                </span>
              </button>
              <IconButton
                icon={PushPin}
                size="s"
                label={
                  project.pinned ? `Take the pin out of ${project.name}` : `Pin ${project.name} to the top`
                }
                pressed={project.pinned}
                onClick={() => void setPinned(project, !project.pinned)}
              />
              <Menu items={() => menuFor(project)} align="end">
                <button type="button" className={css.more} aria-label={`More for ${project.name}`}>
                  <DotsThree size={18} weight="bold" aria-hidden="true" />
                </button>
              </Menu>
            </li>
          ))}
        </ul>
        {shown.length === 0 && (
          <p className={css.none}>
            {text ? `Nothing here called "${text}".` : 'Projects you open show up here.'}
          </p>
        )}
      </div>
    </Dialog>
  );
}
