import { useState } from 'react';
import { create } from 'zustand';
import type { ConnectedAgent } from '../../../shared';
import { useAgents } from '../../state/agents';
import { Button, Dialog } from '../../ui';
import css from './Agents.module.css';
import { Available } from './Available';
import { Connected } from './Connected';
import { SignInDialog } from './SignIn';
import { openSignIn, useConnect } from './store';

export interface ConnectAgentsProps {
  /** `setup`: the calm version for the first run. `manage`: everything, for settings. */
  mode: 'setup' | 'manage';
  onConnected?: (agent: ConnectedAgent) => void;
}

export function ConnectAgents({ mode, onConnected }: ConnectAgentsProps) {
  const some = useAgents((s) => s.connected.length > 0);
  if (mode === 'setup') {
    // Setup has its own button for the practice agent.
    return (
      <div className={css.board}>
        <Available mode="setup" practice={false} onConnected={onConnected} />
        <SignInDialog onSignedIn={onConnected} />
      </div>
    );
  }
  return (
    <div className={css.manage}>
      <Connected />
      {some && <h3 className={css.heading}>Connect another</h3>}
      <Available mode="settings" practice onConnected={onConnected} />
      <SignInDialog onSignedIn={onConnected} />
    </div>
  );
}

const useDialog = create<{ open: boolean; signIn: boolean }>(() => ({ open: false, signIn: false }));
export const openConnectDialog = () => useDialog.setState({ open: true });
/** Only the sign-in, for an agent that's connected already. */
export function openSignInDialog(agent: ConnectedAgent) {
  useDialog.setState({ signIn: true });
  openSignIn(agent);
}

export function ConnectDialog() {
  const { open, signIn } = useDialog();
  const signingIn = useConnect((s) => s.signingIn !== null);
  const [fresh, setFresh] = useState<string | null>(null);
  const close = () => {
    useDialog.setState({ open: false });
    setFresh(null);
  };
  return (
    <>
      <Dialog
        open={open}
        onClose={close}
        className={css.dialog}
        title="Connect an agent"
        art="agent"
        text="Use a coding agent you already have, with your own account, or bring an API key."
        actions={
          <Button look={fresh ? 'primary' : 'quiet'} onClick={close}>
            {fresh ? 'Done' : 'Close'}
          </Button>
        }
      >
        <div className={css.scroll}>
          <Available mode="dialog" practice onConnected={(agent) => setFresh(agent.id)} />
        </div>
      </Dialog>
      {(open || (signIn && signingIn)) && <SignInDialog onSignedIn={(agent) => setFresh(agent.id)} />}
    </>
  );
}
