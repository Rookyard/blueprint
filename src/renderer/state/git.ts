import { create } from 'zustand';
import type { GitBusy, GitState } from '../../shared';
import { api } from '../api';

interface GitStore {
  git: GitState;
  busy: GitBusy | null;
}
export const useGit = create<GitStore>(() => ({ git: { kind: 'no-project' }, busy: null }));

export function startGit(): void {
  let asked = 0;
  const reload = async () => {
    const mine = ++asked;
    const git = await api.git.state().catch((): GitState => ({ kind: 'no-project' }));
    if (mine === asked) useGit.setState({ git });
  };
  api.on('git:changed', (git) => {
    asked++;
    useGit.setState({ git });
  });
  api.on('git:busy', (busy) => useGit.setState({ busy }));
  api.on('projects:opened', () => void reload());
  api.on('projects:closed', () => {
    asked++;
    useGit.setState({ git: { kind: 'no-project' }, busy: null });
  });
  void reload();
}
