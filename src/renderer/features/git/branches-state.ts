/** The list of branches, read when someone wants to see it and again whenever git's state changes. */
import { useEffect, useState } from 'react';
import type { GitBranch } from '../../../shared';
import { api } from '../../api';
import { useGit } from '../../state/git';

export function useBranches(wanted: boolean): GitBranch[] | null {
  const [list, setList] = useState<GitBranch[] | null>(null);
  const version = useGit((s) => (s.git.kind === 'ready' ? s.git.version : -1));
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version can be another list
  useEffect(() => {
    if (!wanted || version < 0) return;
    let current = true;
    api.git.branches().then(
      (next) => current && setList(next),
      () => current && setList((old) => old ?? []),
    );
    return () => {
      current = false;
    };
  }, [wanted, version]);
  return list;
}
/** "2 to send, 1 to get", or what else there is to say about a branch and its server. */
export function sayApart({ upstream, gone, ahead = 0, behind = 0, remote }: GitBranch): string {
  if (remote) return '';
  if (gone) return 'gone from the server';
  if (!upstream) return 'only here';
  const parts = [ahead > 0 && `${ahead} to send`, behind > 0 && `${behind} to get`].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'same as the server';
}
