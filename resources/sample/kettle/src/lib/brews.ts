import type { Tea } from '../data/teas';
import { readStore, writeStore } from './store';

export interface Brew {
  teaId: string;
  name: string;
  at: number;
}

const KEY = 'kettle.brews';
const KEEP = 20;

/** Brews from newest to oldest. */
export function loadBrews(): Brew[] {
  return readStore<Brew[]>(KEY, []).filter(isBrew);
}

/** Adds a brew and returns the new list. */
export function addBrew(tea: Tea): Brew[] {
  const brew: Brew = { teaId: tea.id, name: tea.name, at: Date.now() };
  const next = [brew, ...loadBrews()].slice(0, KEEP);
  writeStore(KEY, next);
  return next;
}

export function countToday(brews: Brew[]): number {
  const today = new Date().toDateString();
  return brews.filter((brew) => new Date(brew.at).toDateString() === today).length;
}

function isBrew(value: unknown): value is Brew {
  return typeof value === 'object' && value !== null && 'teaId' in value && 'at' in value;
}
