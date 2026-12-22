/** One commit: what it says, what it touches, and every line of it. */
import {
  ArrowSquareOut,
  ArrowUUpLeft,
  CaretLeft,
  Copy,
  DotsThree,
  GitBranch as Glyph,
  Scissors,
  Tag,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { baseName, type GitCommit, type GitCommitDetail, type GitReady } from '../../../shared';
import { api } from '../../api';
import { Button, Empty, IconButton, Menu, type MenuItem, When } from '../../ui';
import { fileIcon } from '../files/public';
import { About } from '../notes/public';
import { copy, newBranch, openPage, pageOf, tagCommit, takeBack, takeOut } from './actions';
import css from './Commit.module.css';
import { Difference, Slow } from './Difference';
import { NamesHere } from './History';
import { useGitView } from './store';
import { TouchMap } from './TouchMap';
import { MARK_WORDS, shortId, toneOf } from './words';

/** What can be done with a commit, on the right mouse button and behind the dots. */
export function commitMenu(git: GitReady, commit: GitCommit): MenuItem[] {
  const page = pageOf(git, commit);
  const free = !git.middle;
  return [
    ...(free && commit.id === git.head && !commit.shared && commit.parents.length < 2
      ? [
          {
            label: 'Take it back and change it (reset)',
            icon: ArrowUUpLeft,
            run: () => void takeBack(commit),
          },
        ]
      : []),
    ...(free
      ? [{ label: 'Take it out again (revert)', icon: Scissors, run: () => void takeOut(commit) }]
      : []),
    ...(free
      ? [
          {
            label: 'New branch from here',
            icon: Glyph,
            run: () => void newBranch({ name: `"${commit.title}"`, id: commit.id }),
          },
        ]
      : []),
    { label: 'Tag it', icon: Tag, run: () => void tagCommit(commit) },
    'divider',
    { label: 'Copy its number', icon: Copy, run: () => void copy(commit.id, 'its number') },
    ...(page
      ? [{ label: "See it on the server's page", icon: ArrowSquareOut, run: () => void openPage(page) }]
      : []),
  ];
}

/** Commits never change, only the names that point to them do. Those come with the list. */
function useCommit(id: string | null, version: number) {
  const [found, setFound] = useState<{ detail?: GitCommitDetail; problem?: string }>({});
  // biome-ignore lint/correctness/useExhaustiveDependencies: another version can have other names here
  useEffect(() => {
    if (!id) return;
    let current = true;
    api.git.show(id).then(
      (detail) => current && setFound({ detail }),
      (error) => current && setFound({ problem: error instanceof Error ? error.message : '' }),
    );
    return () => {
      current = false;
    };
  }, [id, version]);
  return found;
}

const MOST = 300;
export function Commit({ git, id, onBack }: { git: GitReady; id: string | null; onBack?: () => void }) {
  const { detail, problem } = useCommit(id, git.version);
  const asked = useGitView((s) => s.commitPath);
  const files = detail?.files;
  const paths = useMemo(() => files?.map((f) => f.path) ?? [], [files]);
  if (!id) return null;
  if (problem !== undefined) return <Empty title="This commit can't be shown" text={problem} />;
  if (!detail || !files) {
    return (
      <div style={{ padding: 20 }}>
        <Slow label="Reading the commit" />
      </div>
    );
  }
  const file = files.find((f) => f.path === asked) ?? files[0];
  const merge = detail.parents.length > 1;
  return (
    <article className={css.commit} aria-label={`Commit: ${detail.title}`}>
      <header className={css.header}>
        <div className={css.top}>
          {onBack && <IconButton icon={CaretLeft} label="Back to the list" onClick={onBack} />}
          <h2>{detail.title}</h2>
          <div className={css.actions}>
            {!git.middle && (
              <Button icon={Scissors} onClick={() => void takeOut(detail)}>
                Take it out
              </Button>
            )}
            <Menu items={() => commitMenu(git, detail)} align="end">
              <button type="button" className={css.dots} aria-label="More for this commit">
                <DotsThree size={18} weight="bold" aria-hidden="true" />
              </button>
            </Menu>
          </div>
        </div>
        {detail.body && <p className={`voice selectable ${css.body}`}>{detail.body}</p>}
        <div className={css.meta}>
          <span title={detail.email}>{detail.author}</span>
          <span className={css.dot} />
          <When at={detail.at} />
          <span className={css.dot} />
          <button
            type="button"
            className={`code ${css.id}`}
            title="Copy its number"
            aria-label={`${shortId(detail.id)}, copy the whole number`}
            onClick={() => void copy(detail.id, 'its number')}
          >
            {shortId(detail.id)}
          </button>
          {git.remotes.length > 0 && !detail.shared && (
            <>
              <span className={css.dot} />
              <span>only on this computer</span>
            </>
          )}
          {merge && (
            <>
              <span className={css.dot} />
              <span>brings two lines together</span>
            </>
          )}
          <NamesHere commit={detail} branch={git.branch} most={4} />
        </div>
      </header>
      {files.length === 0 ? (
        <Empty
          title={merge ? 'Nothing of its own' : 'No file in it'}
          text={
            merge ? 'Everything it brought in is in the commits it follows.' : 'This commit only has words.'
          }
        />
      ) : (
        <>
          <TouchMap source={detail.id} paths={paths} rows={3} of="This commit" />
          <div className={css.inside}>
            <nav className={css.files} aria-label="Files in this commit">
              {files.slice(0, MOST).map((f) => {
                const Icon = fileIcon(f.path);
                return (
                  <About key={f.path} target={{ path: f.path }} side="right" patient>
                    <button
                      type="button"
                      aria-current={f === file}
                      data-mark={toneOf(f.mark)}
                      title={f.from ? `${f.from} moved to ${f.path}` : f.path}
                      onClick={() => useGitView.setState({ commitPath: f.path, symbol: null })}
                    >
                      <Icon size={15} aria-hidden="true" />
                      <span>{baseName(f.path)}</span>
                      <small>
                        {f.plus ? <ins>+{f.plus}</ins> : null}
                        {f.minus ? <del>−{f.minus}</del> : null}
                      </small>
                    </button>
                  </About>
                );
              })}
              {files.length > MOST && (
                <p className={css.rest}>And {(files.length - MOST).toLocaleString()} more files.</p>
              )}
            </nav>
            {file && (
              <Difference
                key={`${detail.id}:${file.path}`}
                source={detail.id}
                path={file.path}
                from={file.from}
                mark={MARK_WORDS[file.mark]}
              />
            )}
          </div>
        </>
      )}
    </article>
  );
}
