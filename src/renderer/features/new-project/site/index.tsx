/** The building site beside the questions of a new project, and the move that sets the building down in the town. */
import type { LanguageId } from '../../../../shared';

export interface Plan {
  /** The id the project will have. It decides what kind of building it is, here and in the town. */
  id: string;
  name: string;
  language: LanguageId | null;
  /** It starts with a small program that runs, and not with an empty folder. */
  baseplate: boolean;
  message: string;
  /** What has been answered so far. */
  settled: { name: boolean; place: boolean; language: boolean; baseplate: boolean; message: boolean };
}

/** Fills the box it's in. */
export function Site({ plan }: { plan: Plan }) {
  return <div data-site={plan.id} />;
}

/**
 * From the site to the town on the home screen, where the building is set down, and in through its door.
 * `ready` ends when the project is open behind the picture. Resolves when nothing of the picture is left.
 */
export async function setDown(_: { plan: Plan; ready: Promise<unknown> }): Promise<void> {}
