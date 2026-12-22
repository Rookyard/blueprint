/** What other areas may use from connecting agents. */
import { Tooltip } from 'radix-ui';
import { createRoot } from 'react-dom/client';
import { ConnectDialog, openConnectDialog } from './ConnectAgents';

export { ConnectAgents, type ConnectAgentsProps } from './ConnectAgents';

let mounted = false;
/** Opens the same thing in a dialog, from anywhere. */
export function connectAgent(): void {
  if (!mounted) {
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
  openConnectDialog();
}
