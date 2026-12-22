import { create } from 'zustand';
import type { AppInfo, Project, RecentProject } from '../../shared';
import { api } from '../api';
import { setDateHabits } from '../ui/dates';

interface ProjectState {
  current: Project | null;
  recent: RecentProject[];
  app: AppInfo;
}
export const useProject = create<ProjectState>(() => ({
  current: null,
  recent: [],
  app: { version: '', platform: 'web', isPreview: false, suggestedName: null },
}));

export async function startProject(): Promise<void> {
  const [current, recent, app] = await Promise.all([
    api.projects.current(),
    api.projects.recent(),
    api.app.info(),
  ]);
  setDateHabits(app);
  useProject.setState({ current, recent, app });
  api.on('projects:opened', (project) => useProject.setState({ current: project }));
  api.on('projects:closed', () => useProject.setState({ current: null }));
  api.on('projects:recent-changed', (next) => useProject.setState({ recent: next }));
}
