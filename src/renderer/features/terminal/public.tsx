/** What other features may use from the terminal. */
import { AppError } from '../../../shared';
import { api } from '../../api';
import { togglePanel } from '../../workspace/store';
import { haveOne, newTerminal, takeFocus, useTerminals } from './terminals';

export { type Place, placesIn } from './places';

/** Writes a command in the terminal and leaves it there. The person reads it and presses Enter themselves. */
export async function putInTerminal(command: string): Promise<void> {
  togglePanel('bottom', 'terminal', true);
  await haveOne();
  // Not into a program that's busy in there: it would take the command for an answer.
  const { running, active: front } = useTerminals.getState();
  if (front && running[front]) await newTerminal();
  const { active, problem } = useTerminals.getState();
  if (!active) {
    if (problem) throw new AppError(problem.code, problem.message, problem.hint);
    return;
  }
  // A line break would run it.
  await api.terminal.write(active, command.replace(/[\r\n]+/g, ' '));
  takeFocus();
}
