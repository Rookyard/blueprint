import { create } from 'zustand';
import { type AppInfo, isMac, type Project, type RecentProject } from '../../shared';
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

/** A folder's address for people to read. On a Mac their own folder is `~`. */
export function sayFolder(root: string, home = useProject.getState().app.home): string {
  if (!isMac || !home || !`${root}/`.startsWith(`${home}/`)) return root;
  return `~${root.slice(home.length)}`;
}

export async function startProject(): Promise<void> {
  // Listening comes first. A project can open while the questions below are still being answered, and
  // then what the answer says is already old.
  const heard: Partial<Pick<ProjectState, 'current' | 'recent'>> = {};
  const hear = (news: typeof heard) => {
    Object.assign(heard, news);
    useProject.setState(news);
  };
  api.on('projects:opened', (project) => hear({ current: project }));
  api.on('projects:closed', () => hear({ current: null }));
  api.on('projects:recent-changed', (recent) => hear({ recent }));
  const [current, recent, app] = await Promise.all([
    api.projects.current(),
    api.projects.recent(),
    api.app.info(),
  ]);
  setDateHabits(app);
  useProject.setState({ current, recent, app, ...heard });
}
