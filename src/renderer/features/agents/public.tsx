/** What other features may use from connecting agents. */
import { Tooltip } from 'radix-ui';
import { createRoot } from 'react-dom/client';
import type { ConnectedAgent } from '../../../shared';
import { ConnectDialog, openConnectDialog, openSignInDialog } from './ConnectAgents';

export { ConnectAgents, type ConnectAgentsProps } from './ConnectAgents';

let mounted = false;
function mount(): void {
  if (mounted) return;
  mounted = true;
  // The dialog has its own place in the page, so no screen has to make room for it.
  const place = document.createElement('div');
  document.body.append(place);
  createRoot(place).render(
    <Tooltip.Provider delayDuration={450} skipDelayDuration={250}>
      <ConnectDialog />
    </Tooltip.Provider>,
  );
}
/** Opens the same thing in a dialog, from anywhere. */
export function connectAgent(): void {
  mount();
  openConnectDialog();
}
/** The program's own sign-in, for an agent that turned out not to be signed in. */
export function signInTo(agent: ConnectedAgent): void {
  mount();
  openSignInDialog(agent);
}
