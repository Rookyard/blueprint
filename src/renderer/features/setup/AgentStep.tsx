import { useRef, useState } from 'react';
import { api } from '../../api';
import { useClearSky } from '../../app/Backdrop';
import { useAgents } from '../../state/agents';
import { Button, toastError } from '../../ui';
import { ConnectAgents } from '../agents/public';
import css from './Setup.module.css';

/** Connecting is optional. Every way on is open from the start. */
export function AgentStep({ hidden, onFinish }: { hidden: boolean; onFinish: () => Promise<void> }) {
  const connected = useAgents((s) => s.connected);
  const [busy, setBusy] = useState(false);
  const caption = useRef<HTMLSpanElement>(null);
  useClearSky(caption, hidden);
  const go = async (first?: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await first?.();
      await onFinish();
    } catch (error) {
      toastError(error);
      setBusy(false);
    }
  };
  // On the way out nothing changes any more, so the buttons don't jump under the pointer.
  const before = useRef<string[]>([]);
  if (!busy) before.current = connected.map((a) => a.name);
  const names = before.current;
  return (
    <div className={css.body} hidden={hidden}>
      <p id="setup-practice" className={css.caption}>
        <span ref={caption}>
          Connect a coding agent you already use. Or look around first with the practice agent, which follows
          a script and needs no account.
        </span>
      </p>
      <div className={css.agents}>
        <ConnectAgents mode="setup" />
      </div>
      <p className={css.caption} role="status">
        {names.length > 0 && (
          <span>{`${new Intl.ListFormat('en').format(names)} ${names.length === 1 ? 'is' : 'are'} connected.`}</span>
        )}
      </p>
      <div className={css.actions}>
        <div className={css.buttons}>
          {names.length > 0 ? (
            <Button look="primary" size="l" onClick={() => go()}>
              Finish setup
            </Button>
          ) : (
            <>
              <Button size="l" onClick={() => go()}>
                I'll do this later
              </Button>
              <Button
                size="l"
                className={css.quiet}
                onClick={() => go(() => api.agents.connect({ kind: 'practice', auth: 'none' }))}
                aria-describedby="setup-practice"
              >
                Look around with the practice agent
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
