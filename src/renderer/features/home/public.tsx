/** What other features may use from projects: opening, switching and making them. */
export { asBuilding, inTown } from './in-town';

import { type Arrival, openRoot, pickAndOpen, showDialog } from './projects';

/** Asks for a folder and opens it. Settles unsaved work first and explains what goes wrong. */
export const openFolder = (arrival?: Arrival): Promise<void> => pickAndOpen(arrival);
/** Opens a folder by its address, asking first when it's a whole drive or something as big. */
export const openProject = (root: string, arrival?: Arrival): Promise<void> => openRoot(root, arrival);
/** Every project the app remembers, in a dialog, from anywhere. */
export const showProjects = (): void => showDialog('list');
/** The "New project" dialog, from anywhere. */
export const newProject = (): void => showDialog('new');
/** Where the street signs of the town hang, and how they look. */
export { placesFrom, signStyles } from './Town';
