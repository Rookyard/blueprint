/** What changed inside one file. */
import { type ReactNode, useEffect, useState } from 'react';
import type { FileEdit, FileVersion } from '../../../shared';
import { DiffView } from '../editor/public';
import css from './Detail.module.css';

/** One side of one file. `run` is a stretch of it, when someone else changed it in the middle. */
export type ReadSide = (path: string, side: 'before' | 'after', run?: number) => Promise<FileVersion>;

interface Sides {
  before: string | null;
  after: string | null;
}
type Loaded = { state: 'text'; parts: Sides[] } | { state: 'binary' | 'lost' | 'big' } | { state: 'reading' };

/** Both sides of one file. Reads a little later while someone is dragging through many stops. */
function useSides(id: string, file: FileEdit, readSide: ReadSide): { loaded: Loaded; of: string } {
  const [result, setResult] = useState<{ loaded: Loaded; of: string }>({
    loaded: { state: 'reading' },
    of: '',
  });
  const { path, from, notKept, binary, before, after } = file;
  const runs = file.runs?.length ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `after` tells that an open turn wrote again
  useEffect(() => {
    if (notKept || binary) {
      setResult({ loaded: { state: notKept ? 'big' : 'binary' }, of: path });
      return;
    }
    let current = true;
    const read = async () => {
      const side = async (which: 'before' | 'after', run?: number) => {
        const at = which === 'before' && from ? from : path;
        const version = await readSide(at, which, run);
        if (version.exists && version.text === null) throw new Error('lost');
        return version.text;
      };
      const list = runs > 1 ? [...Array(runs).keys()] : [undefined];
      const parts = await Promise.all(
        list.map(async (run) => ({ before: await side('before', run), after: await side('after', run) })),
      );
      if (current) setResult({ loaded: { state: 'text', parts }, of: path });
    };
    const timer = setTimeout(() => {
      read().catch(() => current && setResult({ loaded: { state: 'lost' }, of: path }));
    }, 40);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [id, path, from, notKept, binary, before, after, runs]);
  return result;
}

export function Change({ id, file, read }: { id: string; file: FileEdit; read: ReadSide }) {
  const { loaded, of } = useSides(id, file, read);
  if (loaded.state === 'reading') return null;
  const say = (text: ReactNode) => <p className={css.note}>{text}</p>;
  if (loaded.state === 'big') {
    return say('This file is too big to keep copies of. The limit is in Settings, under Timeline.');
  }
  if (loaded.state === 'binary')
    return say("This file isn't text, so there's no change to show. It can still be brought back.");
  if (loaded.state !== 'text') return say("The saved copy of this version is damaged, so it can't be shown.");
  const { parts } = loaded;
  if (parts.length === 1 && parts[0]) {
    return (
      <>
        {file.change === 'moved' &&
          file.plus + file.minus === 0 &&
          say(`Moved from ${file.from}. Nothing inside changed.`)}
        <DiffView path={of} before={parts[0].before} after={parts[0].after} fold />
      </>
    );
  }
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it
    <section className={css.parts} aria-label="The changes, in order" tabIndex={0}>
      {say('Someone else changed this file in the middle. These are only the changes made here, in order.')}
      {parts.map((part, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: parts are only ever added at the end
        <DiffView key={i} path={of} before={part.before} after={part.after} fold fit />
      ))}
    </section>
  );
}
