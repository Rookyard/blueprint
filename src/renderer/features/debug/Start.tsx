/** "What do you want to run?": what the project can start, the open file, or a program that runs already. */
import { useEffect, useId, useRef, useState } from 'react';
import { AppError, type DebugLanguage, type DebugTarget, type ProjectPath } from '../../../shared';
import { api } from '../../api';
import { Button, Choice, Dialog, Switch, TextField, toastError, Working } from '../../ui';
import { activeTab, pathOfTab } from '../../workspace/store';
import { putInTerminal } from '../terminal/public';
import { begin, useDebugUi } from './actions';
import css from './Dialogs.module.css';
import { remembered } from './remembered';
import { joinWords, splitWords } from './where';

const close = () => useDebugUi.setState({ choosing: null });
export function Start() {
  const choosing = useDebugUi((s) => s.choosing);
  return (
    <Dialog
      open={choosing !== null}
      onClose={close}
      title="What do you want to run?"
      art="run"
      className={css.start}
    >
      {choosing && <Choose path={choosing.path} />}
    </Dialog>
  );
}

const JOIN = 'join';
/** The languages whose running programs can be joined, and the usual port each waits on. */
const LANGUAGES: Array<{ value: DebugLanguage; label: string }> = [
  { value: 'javascript', label: 'JavaScript' },
];
const PORTS: Partial<Record<DebugLanguage, string>> = { javascript: '9229' };

/** A file somebody pointed at comes first. The one that's only open comes after the project's own. */
async function findTargets(path: ProjectPath | null, pointed: boolean): Promise<DebugTarget[]> {
  const [all, one] = await Promise.all([
    api.debug.targets(),
    path ? api.debug.targetFor(path).catch(() => null) : null,
  ]);
  if (!one || all.some((t) => t.id === one.id)) return all;
  return pointed ? [one, ...all] : [...all, one];
}

function Choose({ path }: { path?: ProjectPath }) {
  const name = useId();
  const { last } = remembered();
  const [targets, setTargets] = useState<DebugTarget[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [args, setArgs] = useState(joinWords(last?.start.args ?? []));
  const [stopAtStart, setStopAtStart] = useState(last?.start.stopAtStart ?? false);
  const [language, setLanguage] = useState<DebugLanguage>(last?.start.language ?? 'javascript');
  const [port, setPort] = useState(last?.start.port ? String(last.start.port) : '');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: looks once, when it opens
  useEffect(() => {
    let over = false;
    const front = path ?? pathOfTab(activeTab());
    findTargets(front, path !== undefined).then(
      (found) => {
        if (over) return;
        setTargets(found);
        const usual = path
          ? found.find((t) => t.path === path)
          : found.find((t) => t.id === last?.start.targetId);
        const joined = !path && last?.start.port;
        setPicked(joined ? JOIN : ((usual ?? found.find((t) => !t.needs) ?? found[0])?.id ?? JOIN));
      },
      (error) => {
        if (over) return;
        setTargets([]);
        setPicked(JOIN);
        setProblem(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      over = true;
    };
  }, []);

  const form = useRef<HTMLFormElement>(null);
  // There was nothing to choose from when the dialog opened. From here Enter runs it.
  const here = targets !== null;
  useEffect(() => {
    if (here) form.current?.querySelector<HTMLElement>('input:checked')?.focus();
  }, [here]);

  const target = targets?.find((t) => t.id === picked);
  const joining = picked === JOIN;
  const portNumber = Number(port || PORTS[language]);
  const goodPort = Number.isInteger(portNumber) && portNumber > 0 && portNumber < 65536;
  const ready = !busy && (joining ? goodPort : target !== undefined && !target.needs);
  const start = async () => {
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    const words = splitWords(args);
    try {
      if (joining) await begin({ port: portNumber, language }, `the program on port ${portNumber}`);
      else if (target) {
        await begin(
          {
            targetId: target.id,
            ...(target.path ? { path: target.path } : {}),
            ...(words.length > 0 ? { args: words } : {}),
            ...(stopAtStart ? { stopAtStart } : {}),
          },
          target.title,
        );
      }
    } catch (error) {
      const more = error instanceof AppError && error.hint ? ` ${error.hint}` : '';
      setProblem(`${error instanceof Error ? error.message : String(error)}${more}`);
    }
    setBusy(false);
  };

  if (!targets) {
    return (
      <div className={css.looking}>
        <Working kind="read" label="Looking at what this project can run" />
      </div>
    );
  }
  return (
    <form
      ref={form}
      onSubmit={(e) => {
        e.preventDefault();
        void start();
      }}
    >
      <fieldset className={css.targets}>
        <legend className="visually-hidden">What to run</legend>
        {targets.map((t) => (
          <label key={t.id} className={css.target} onDoubleClick={() => void start()}>
            <input type="radio" name={name} checked={t.id === picked} onChange={() => setPicked(t.id)} />
            <span>
              <b>{t.title}</b>
              {t.command !== t.title && <span className="code">{t.command}</span>}
            </span>
            {t.needs && <small>needs {t.needs.what}</small>}
          </label>
        ))}
        <label className={css.target}>
          <input type="radio" name={name} checked={joining} onChange={() => setPicked(JOIN)} />
          <span>
            <b>A program that's running already</b>
            <span>A Node program on this computer, started with --inspect</span>
          </span>
        </label>
      </fieldset>
      {target?.needs && <Needs needs={target.needs} />}
      {joining ? (
        <div className={css.join}>
          {LANGUAGES.length > 1 && (
            <Choice label="Language" value={language} options={LANGUAGES} onChange={setLanguage} />
          )}
          <TextField
            label="Port"
            code
            inputMode="numeric"
            placeholder={PORTS[language] ?? ''}
            value={port}
            problem={goodPort ? undefined : 'A number up to 65535.'}
            onChange={(e) => setPort(e.target.value.trim())}
          />
        </div>
      ) : (
        !target?.needs && (
          <div className={css.options}>
            <TextField
              label="Words to start it with"
              code
              placeholder="--port 3000"
              value={args}
              onChange={(e) => setArgs(e.target.value)}
            />
            <div className={css.switch}>
              <span>Stop at the first line</span>
              <Switch label="Stop at the first line" checked={stopAtStart} onChange={setStopAtStart} />
            </div>
          </div>
        )
      )}
      {problem && (
        <p className={css.problem} role="alert">
          {problem}
        </p>
      )}
      <div className={css.actions}>
        <Button look="quiet" onClick={close}>
          Cancel
        </Button>
        <Button look="primary" type="submit" disabled={!ready}>
          {joining ? 'Join it' : 'Run it'}
        </Button>
      </div>
    </form>
  );
}
function Needs({ needs }: { needs: NonNullable<DebugTarget['needs']> }) {
  const { what, fix } = needs;
  return (
    <div className={css.needs}>
      <p>
        This needs {what} first.{fix && ' You can read the command before you run it.'}
      </p>
      {fix && (
        <>
          <code>{fix}</code>
          <Button
            onClick={() => {
              close();
              void putInTerminal(fix).catch(toastError);
            }}
          >
            Put it in the terminal
          </Button>
        </>
      )}
    </div>
  );
}
