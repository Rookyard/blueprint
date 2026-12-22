/** Two points on the line, and everything that's different between them. */
import { ArrowRight, CaretLeft, X } from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import type { FileEdit, Moment } from '../../../shared';
import { api } from '../../api';
import { Button, Empty, IconButton, toastError, Working } from '../../ui';
import { Change, type ReadSide } from './Change';
import css from './Detail.module.css';
import { FileList } from './FileList';
import { sayMoment } from './rows';
import { pick, useTimeline } from './store';

export function Comparison({
  earlier,
  later,
  onBack,
}: {
  earlier: Moment;
  later: Moment;
  onBack?: () => void;
}) {
  const [files, setFiles] = useState<FileEdit[] | null>(null);
  const path = useTimeline((s) => s.path);
  // The later one can be a turn that's still going on.
  const ends = later.files;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `ends` tells that the later one grew
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      Promise.resolve(api.history.compare?.(earlier.id, later.id) ?? []).then(
        (list) => current && setFiles(list),
        toastError,
      );
    }, 60);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [earlier.id, later.id, ends]);
  const read = useCallback<ReadSide>(
    (at, side) => api.history.fileAt(side === 'before' ? earlier.id : later.id, at, 'after'),
    [earlier.id, later.id],
  );
  const file = files?.find((f) => f.path === path) ?? files?.[0];
  const plus = files?.reduce((n, f) => n + f.plus, 0) ?? 0;
  const minus = files?.reduce((n, f) => n + f.minus, 0) ?? 0;
  return (
    <article className={css.detail} aria-label="Two points compared">
      <header className={css.header}>
        <div className={css.top}>
          {onBack && <IconButton icon={CaretLeft} label="Back to the line" onClick={onBack} />}
          <div className={css.heading}>
            <h2>What changed in between</h2>
            <p className={css.ends}>
              <button type="button" onClick={() => pick(earlier.id)}>
                <b>{earlier.label ?? earlier.title}</b>
                <span>{sayMoment(earlier.at)}</span>
              </button>
              <ArrowRight size={15} aria-label="to" />
              <button type="button" onClick={() => pick(later.id)}>
                <b>{later.label ?? later.title}</b>
                <span>{sayMoment(later.at)}</span>
              </button>
            </p>
          </div>
          <Button icon={X} onClick={() => pick(later.id)}>
            Stop comparing
          </Button>
        </div>
      </header>
      {files === null ? (
        <div className={css.nothing}>
          <Working kind="read" label="Comparing" />
        </div>
      ) : !file ? (
        <Empty title="No difference" text="The project was the same at both points." />
      ) : (
        <div className={css.body}>
          <FileList files={files} picked={file.path} symbolId={null} />
          <section className={css.change}>
            <div className={css.bar}>
              <span className={css.path} title={file.path}>
                {file.path}
              </span>
              <span className={css.sum}>
                {files.length === 1 ? '1 file' : `${files.length} files`}
                {plus > 0 && <ins>+{plus}</ins>}
                {minus > 0 && <del>−{minus}</del>}
              </span>
            </div>
            <div className={css.stage}>
              <Change id={`${earlier.id}:${later.id}`} file={file} read={read} />
            </div>
          </section>
        </div>
      )}
    </article>
  );
}
