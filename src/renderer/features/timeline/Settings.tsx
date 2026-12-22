/** How much the timeline keeps, and what it takes on disk. */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { useProject } from '../../state/project';
import { changeSettings, useSettings } from '../../state/settings';
import { Select, toastError } from '../../ui';
import { sayDay } from './rows';
import css from './Settings.module.css';

const DAYS = [30, 90, 180, 365, 3650];
const SIZES = [250, 500, 1000, 2000, 5000, 10000];
const FILES = [1, 5, 10, 25, 50];
const saySize = (mb: number) => (mb >= 1000 ? `${mb / 1000} GB` : `${mb} MB`);
const sayDays = (days: number) => (days >= 3650 ? '10 years' : days === 365 ? '1 year' : `${days} days`);

export function TimelineSettings() {
  const history = useSettings((s) => s.history);
  const project = useProject((s) => s.current);
  const [storage, setStorage] = useState<Awaited<ReturnType<typeof api.history.storage>> | null>(null);
  const read = useCallback(() => {
    if (project) void api.history.storage().then(setStorage, toastError);
    else setStorage(null);
  }, [project]);
  useEffect(read, [read]);

  const set = (patch: Partial<typeof history>) => void changeSettings({ history: patch }).catch(toastError);
  const pick = (list: number[], value: number) => [...new Set([...list, value])].sort((a, b) => a - b);
  const used = storage ? storage.bytes / 1024 / 1024 : 0;
  return (
    <div className={css.settings}>
      {project && storage && (
        <div className={css.storage}>
          <p>
            <b>{used < 0.1 ? 'Less than 0.1 MB' : `${used < 10 ? used.toFixed(1) : Math.round(used)} MB`}</b>{' '}
            of {saySize(history.maxSizeMb)} used for {project.name}
          </p>
          <div className={css.bar} aria-hidden="true">
            <span style={{ width: `${Math.max(0.5, Math.min(100, (used / history.maxSizeMb) * 100))}%` }} />
          </div>
          <p className={css.quiet}>
            {storage.moments === 1 ? '1 point' : `${storage.moments} points`} on the line
            {storage.oldest &&
              `, the first from ${sayDay(storage.oldest).toLowerCase() === 'today' ? 'today' : sayDay(storage.oldest)}`}
          </p>
        </div>
      )}
      <Row
        title="Keep changes for"
        text="Older ones are cleaned up when a project opens. Pinned points, the first day and recent safety copies always stay."
      >
        <Select
          label="Keep changes for"
          value={String(history.keepDays)}
          options={pick(DAYS, history.keepDays).map((d) => ({ value: String(d), label: sayDays(d) }))}
          onChange={(v) => set({ keepDays: Number(v) })}
        />
      </Row>
      <Row title="Room for each project" text="When it's full, the oldest changes make room for new ones.">
        <Select
          label="Room for each project"
          value={String(history.maxSizeMb)}
          options={pick(SIZES, history.maxSizeMb).map((s) => ({ value: String(s), label: saySize(s) }))}
          onChange={(v) => set({ maxSizeMb: Number(v) })}
        />
      </Row>
      <Row
        title="Biggest file to copy"
        text="Bigger files are still listed when they change, but they can't be brought back."
      >
        <Select
          label="Biggest file to copy"
          value={String(history.maxFileMb)}
          options={pick(FILES, history.maxFileMb).map((s) => ({ value: String(s), label: `${s} MB` }))}
          onChange={(v) => set({ maxFileMb: Number(v) })}
        />
      </Row>
    </div>
  );
}
function Row({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <div className={css.row}>
      <div>
        <h3>{title}</h3>
        <p className={css.quiet}>{text}</p>
      </div>
      {children}
    </div>
  );
}
