/** A file as it was at some point, to read next to the one in the project now. */
import { ArrowUUpLeft, ClockCounterClockwise } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import type { FileVersion, Moment } from '../../../shared';
import { baseName } from '../../../shared';
import { api } from '../../api';
import { Button, Choice, Empty } from '../../ui';
import type { ViewProps } from '../../workspace/registry';
import { openView } from '../../workspace/store';
import { CodeBox, DiffView } from '../editor/public';
import { goBackTo } from './actions';
import css from './OldVersion.module.css';
import { sayMoment } from './rows';

export interface OldVersionParams {
  momentId: string;
  path: string;
  side: 'before' | 'after';
}
export function OldVersion({ params, visible }: ViewProps<OldVersionParams>) {
  const { momentId, path, side } = params;
  const [moment, setMoment] = useState<Moment | null>(null);
  const [old, setOld] = useState<FileVersion | null>(null);
  const [now, setNow] = useState<string | null>(null);
  const [show, setShow] = useState<'then' | 'difference'>('then');
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let current = true;
    Promise.all([api.history.get(momentId), api.history.fileAt(momentId, path, side)]).then(
      ([m, version]) => {
        if (!current) return;
        setMoment(m);
        setOld(version);
      },
      (error: Error) => current && setProblem(error.message),
    );
    return () => {
      current = false;
    };
  }, [momentId, path, side]);
  // Today's file, kept current while it's being compared with.
  useEffect(() => {
    if (!visible) return;
    let current = true;
    const read = () =>
      void api.files.read(path).then(
        (file) => current && setNow(file.text),
        () => current && setNow(null),
      );
    read();
    const stop = api.on('files:changed', (changes) => {
      if (changes.some((c) => c.path === path)) read();
    });
    return () => {
      current = false;
      stop();
    };
  }, [path, visible]);

  if (problem) return <Empty title="This version is gone" text={problem} />;
  if (!moment || !old) return null;
  const when = sayMoment(moment.at);
  // The timeline gives the file as it was on disk, with the line endings Windows uses.
  const same = old.text !== null && old.text.replace(/\r\n?/g, '\n') === now;
  return (
    <div className={css.version}>
      <header className={css.header}>
        <ClockCounterClockwise size={16} aria-hidden="true" />
        <p className={css.title}>
          <b title={path}>{baseName(path)}</b>
          <span>{side === 'before' ? `before ${when}` : when}</span>
        </p>
        <button type="button" className={css.moment} onClick={() => openView('timeline', { momentId, path })}>
          {moment.label ?? moment.title}
        </button>
        <span className={css.space} />
        <div className={css.choice}>
          <Choice
            label="What to show"
            value={show}
            onChange={setShow}
            options={[
              { value: 'then', label: 'As it was' },
              { value: 'difference', label: 'Compared with now' },
            ]}
          />
        </div>
        {same ? (
          <span className={css.same}>Same as now</span>
        ) : (
          <Button
            icon={ArrowUUpLeft}
            onClick={() => void goBackTo({ momentId, side, scope: { kind: 'files', paths: [path] } })}
          >
            Bring it back
          </Button>
        )}
      </header>
      <div className={css.stage}>
        {old.text === null ? (
          <Empty
            title="Nothing to read here"
            text={
              !old.exists
                ? "This file didn't exist at that point."
                : old.binary
                  ? "This file isn't text. It can still be brought back."
                  : 'There is no readable copy of this version.'
            }
          />
        ) : show === 'then' ? (
          <CodeBox path={path} text={old.text} />
        ) : (
          <DiffView path={path} before={old.text} after={now} fold />
        )}
      </div>
    </div>
  );
}
