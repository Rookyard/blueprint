/** What other features may use from projects: opening, switching and making them. */
import { type Arrival, arrive, openRoot, pick, pickAndOpen, showDialog } from './projects';

export { asBuilding, inTown } from './in-town';
export { type Arrival, arrive };

/** Asks for a folder and opens it. Settles unsaved work first and explains what goes wrong. */
export const openFolder = (arrival?: Arrival): Promise<void> => pickAndOpen(arrival);
/** Opens a folder by its address, asking first when it's a whole drive or something as big. */
export const openProject = (root: string, arrival?: Arrival): Promise<void> => openRoot(root, arrival);
/** Every project the app remembers, in a dialog, from anywhere. */
export const showProjects = (): void => showDialog('list');
/** Asks for the folder a new project goes into. Null when they changed their mind. */
export const pickPlace = (): Promise<string | null> => pick('new');
/** Where the street signs of the town hang, and how they look. */
export { placesFrom, signStyles } from './Town';
