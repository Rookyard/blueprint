/** What other areas may use from connecting agents. v0: the props are the promise. */
import type { ConnectedAgent } from '../../../shared';

export interface ConnectAgentsProps {
  /** `setup`: the calm version for the first run. `manage`: everything, for settings. */
  mode: 'setup' | 'manage';
  onConnected?: (agent: ConnectedAgent) => void;
}
/** Finds agents on this computer, connects them, takes API keys and adds more accounts. */
export function ConnectAgents(_props: ConnectAgentsProps) {
  return null;
}
/** Opens the same thing in a dialog, from anywhere. */
export function connectAgent(): void {}
