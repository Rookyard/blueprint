/** The three questions, in order, and the words for each. Pure, so it can be tested on its own. */
import type { ConnectedAgent, Settings } from '../../../shared';
import { themes } from '../../styles/themes';

export type Step = Settings['setupStep'];
/** Where the first run is: at a question, or saying goodbye. */
export type Place = Step | 'done';

export const STEPS: readonly Step[] = ['name', 'look', 'agent'];
export const STEP_LABELS: Record<Step, string> = { name: 'Name', look: 'Look', agent: 'Agent' };

export function stepAfter(step: Step): Place {
  return STEPS[STEPS.indexOf(step) + 1] ?? 'done';
}
export function stepBefore(step: Step): Step | null {
  return STEPS[STEPS.indexOf(step) - 1] ?? null;
}

/** `named('Pick your sky', 'Sam')` is "Pick your sky, Sam", and just "Pick your sky" without a name. */
const named = (line: string, name: string) => (name ? `${line}, ${name}` : line);

export function question(place: Place, name: string): string {
  if (place === 'name') return 'What should we call you?';
  if (place === 'look') return named('Pick your sky', name);
  if (place === 'agent') return "Who's building with you?";
  return named("You're all set", name);
}

export interface Answers {
  name: string;
  theme: Settings['appearance']['theme'];
  agents: ConnectedAgent[];
}
/** What's written in a step's box: the person's own answer, in as few words as possible. */
export function answer(step: Step, { name, theme, agents }: Answers): string | null {
  if (step === 'name') return name || null;
  if (step === 'look') return theme === 'auto' ? 'Time of day' : themes[theme].name;
  const [first, ...others] = agents;
  if (!first) return null;
  return others.length > 0 ? `${first.name} +${others.length}` : first.name;
}
/** Shown in a box the person went past without answering. */
export const WITHOUT: Record<Step, string> = { name: 'No name', look: 'Time of day', agent: 'Later' };
