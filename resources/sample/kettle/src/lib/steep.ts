import type { Strength, Tea } from '../data/teas';

const strengthFactor: Record<Strength, number> = {
  light: 0.85,
  medium: 1,
  strong: 1.2,
};

/** How long to steep a tea, in whole seconds. */
export function steepSeconds(tea: Tea, cup = 1): number {
  const base = tea.steep * strengthFactor[tea.strength];
  return roundToFive(base + extraForCup(cup));
}

/** Each cup after the first needs a little longer. */
function extraForCup(cup: number): number {
  if (cup <= 1) return 0;
  return (cup - 1) * 20;
}

function roundToFive(seconds: number): number {
  return Math.round(seconds / 5) * 5;
}
