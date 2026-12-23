/** What other features may use from making a project. */
import type { Arrival } from '../home/public';
import { openNewProject, useNewProject } from './store';

export { NewProjectPage } from './NewProjectPage';

/** The page where a new project is made, over the whole window, from anywhere. */
export const newProject = (arrival?: Arrival): void => openNewProject(arrival);
/** It covers everything, the sky and the title bar included. */
export const useMakingProject = (): boolean => useNewProject((s) => s.arrival !== null);
