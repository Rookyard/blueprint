/** What a breakpoint does besides stopping: only sometimes, or only writing something down. */
import { useEffect, useRef, useState } from 'react';
import { baseName } from '../../../shared';
import { api } from '../../api';
import { Button, Dialog, TextField } from '../../ui';
import { useDebugUi } from './actions';
import css from './Dialogs.module.css';

const close = () => useDebugUi.setState({ editing: null });
export function Details() {
  const editing = useDebugUi((s) => s.editing);
  const title = editing
    ? `${editing.point ? 'The breakpoint' : 'A breakpoint'} on line ${editing.line} of ${baseName(editing.path)}`
    : '';
  return (
    <Dialog open={editing !== null} onClose={close} title={title} art="run" className={css.details}>
      {editing && <Fields {...editing} />}
    </Dialog>
  );
}
type Editing = NonNullable<ReturnType<typeof useDebugUi.getState>['editing']>;
function Fields({ path, line, point, about }: Editing) {
  const [when, setWhen] = useState(point?.when ?? '');
  const [after, setAfter] = useState(point?.after ? String(point.after) : '');
  const [log, setLog] = useState(point?.log ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // After the dialog took the keyboard for its first field.
    const timer = setTimeout(
      () => form.current?.querySelector<HTMLElement>(`[name="${about}"]`)?.focus(),
      30,
    );
    return () => clearTimeout(timer);
  }, [about]);
  const count = Number(after || 1);
  const goodCount = Number.isInteger(count) && count > 0;
  const save = async () => {
    if (!goodCount) return;
    try {
      await api.debug.setBreakpoint({
        ...(point ? { id: point.id } : {}),
        path,
        line: point?.line ?? line,
        on: true,
        ...(when.trim() ? { when: when.trim() } : {}),
        ...(log.trim() ? { log: log.trim() } : {}),
        ...(count > 1 ? { after: count } : {}),
      });
      close();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <form
      ref={form}
      className={css.fields}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <TextField
        name="when"
        label="Stop only when this is true"
        code
        placeholder='tea.strength === "strong"'
        value={when}
        onChange={(e) => setWhen(e.target.value)}
      />
      <TextField
        name="after"
        label="Stop from this time on"
        code
        inputMode="numeric"
        placeholder="1"
        value={after}
        problem={goodCount ? undefined : 'A number, like 10.'}
        onChange={(e) => setAfter(e.target.value.trim())}
      />
      <TextField
        name="log"
        label="Write this down and don't stop"
        code
        placeholder="Steeping {tea.name} for {seconds}"
        help="Names in braces turn into their values."
        value={log}
        onChange={(e) => setLog(e.target.value)}
      />
      {problem && (
        <p className={css.problem} role="alert">
          {problem}
        </p>
      )}
      <div className={css.actions}>
        <Button look="quiet" onClick={close}>
          Cancel
        </Button>
        <Button look="primary" type="submit" disabled={!goodCount}>
          {point ? 'Save it' : 'Set it'}
        </Button>
      </div>
    </form>
  );
}
