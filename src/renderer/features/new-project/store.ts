/** Whether the page is open, and what should happen once the project is there. */
import { create } from 'zustand';
import type { Arrival } from '../home/public';

export const useNewProject = create<{ arrival: Arrival | null }>(() => ({ arrival: null }));
export const openNewProject = (arrival: Arrival = {}) =>
  useNewProject.setState((s) => (s.arrival ? s : { arrival }));
export const closeNewProject = () => useNewProject.setState({ arrival: null });
