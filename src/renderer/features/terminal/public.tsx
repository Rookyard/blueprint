/** What other areas may use from the terminal. */
import { togglePanel } from '../../workspace/store';
import { showOne, startTerminals, takeFocus } from './terminals';

/** Opens the terminal panel, on one terminal when an id is given. */
export function showTerminal(id?: string): void {
  void startTerminals().then(() => {
    if (id) showOne(id);
    togglePanel('bottom', 'terminal', true);
    takeFocus();
  });
}
