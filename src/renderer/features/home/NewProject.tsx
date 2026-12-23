/** A new project: a name, a place, and maybe the first thing to ask an agent. */
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { AppError } from '../../../shared';
import { api } from '../../api';
import { settleEverything } from '../../app/closing';
import { sayFolder, useProject } from '../../state/project';
import { Button, Dialog, TextField, toastError, Working } from '../../ui';
import css from './Dialogs.module.css';
import { type Arrival, arrive, closeDialog, pick } from './projects';

export function NewProject({ arrival }: { arrival: Arrival }) {
  const preview = useProject((s) => s.app.isPreview);
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<{ message: string; hint?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const messageId = useId();
  const nameField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.projects.newProjectPlace().then(setParent).catch(toastError);
  }, []);

  const slash = parent.includes('\\') ? '\\' : '/';
  const full = `${parent.replace(/[\\/]+$/, '')}${slash}${name.trim() || '...'}`;

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    if (!name.trim()) {
      setProblem({ message: 'It needs a name first.' });
      nameField.current?.focus();
      return;
    }
    if (!(await settleEverything())) return;
    setBusy(true);
    try {
      await api.projects.create({ parent, name });
      closeDialog();
      arrive({ ...arrival, message: message.trim() || arrival.message });
    } catch (error) {
      if (error instanceof AppError) setProblem(error);
      else toastError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={closeDialog} title="New project" art="project">
      <form className={css.form} onSubmit={create}>
        <TextField
          ref={nameField}
          label="Name"
          placeholder="Bird book"
          value={name}
          autoFocus
          maxLength={120}
          onChange={(e) => {
            setName(e.target.value);
            setProblem(null);
          }}
          problem={problem ? [problem.message, problem.hint].filter(Boolean).join(' ') : undefined}
        />
        <div className={css.place}>
          <span>Folder</span>
          <div>
            <output className="selectable">{sayFolder(full)}</output>
            {!preview && (
              <Button onClick={() => void pick('new').then((next) => next && setParent(next))}>Change</Button>
            )}
          </div>
        </div>
        <div className={css.message}>
          <label htmlFor={messageId}>First message to your agent, if you like</label>
          <textarea
            id={messageId}
            rows={3}
            value={message}
            placeholder="Make a page that shows the birds near me"
            onChange={(e) => setMessage(e.target.value)}
          />
          <small>It will be waiting in the chat for you to send.</small>
        </div>
        <div className={css.actions}>
          {busy && <Working kind="write" label="Making the folder" />}
          {!name.trim() && !problem && <small>It needs a name first.</small>}
          <Button look="quiet" onClick={closeDialog}>
            Cancel
          </Button>
          <Button
            look="primary"
            type="submit"
            disabled={busy}
            waits={!name.trim() && 'Type a name first'}
          >
            Create project
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
