/** What other areas may use from the terminal. v0: the arguments are the promise. */
import { togglePanel } from '../../workspace/store';

/** Opens the terminal panel, on one terminal when an id is given. */
export function showTerminal(_id?: string): void {
  togglePanel('bottom', 'terminal', true);
}
