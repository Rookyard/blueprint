/** Nothing is being built: one sentence, a small crane at work, and a way to start. */
import { ChatCircle, Play, Plugs } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { useMotion } from '../../app/motion';
import { useAgents } from '../../state/agents';
import { useProject } from '../../state/project';
import { Button, toastError } from '../../ui';
import { connectAgent } from '../agents/public';
import { draftMessage } from '../chat/public';
import { craneFrame, STILL } from './crane';
import css from './Watch.module.css';

const PRACTICE = 'practice';
const REQUEST = 'Add a longer steep for the second cup';

/** Uses a practice conversation that's free, or starts one. */
async function startPractice(agentId: string) {
  const free = Object.values(useAgents.getState().sessions).find(
    (s) => s.agentId === agentId && s.status === 'ready',
  );
  const session = free ?? (await api.agents.start({ agentId }));
  await api.agents.send(session.id, { text: REQUEST });
}

export function Idle({ visible }: { visible: boolean }) {
  const connected = useAgents((s) => s.connected);
  const isSample = useProject((s) => s.current?.isSample ?? false);
  const [starting, setStarting] = useState(false);
  const practice = isSample ? connected.find((a) => a.kind === PRACTICE) : undefined;
  return (
    <div className={css.idle}>
      <Crane running={visible} />
      <p>When an agent starts building, you’ll see the exact function it’s on, as it types it.</p>
      {practice ? (
        <Button
          look="primary"
          icon={Play}
          disabled={starting}
          onClick={() => {
            setStarting(true);
            startPractice(practice.id)
              .catch(toastError)
              .finally(() => setStarting(false));
          }}
        >
          Start {practice.name}
        </Button>
      ) : connected.length === 0 ? (
        <Button icon={Plugs} onClick={connectAgent}>
          Connect an agent
        </Button>
      ) : (
        <Button icon={ChatCircle} onClick={() => draftMessage({})}>
          Ask an agent for something
        </Button>
      )}
    </div>
  );
}

function Crane({ running }: { running: boolean }) {
  const { calm } = useMotion();
  const [tick, setTick] = useState(0);
  const moving = running && !calm;
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => {
      if (!document.hidden) setTick((t) => t + 1);
    }, 1000 / 12);
    return () => clearInterval(timer);
  }, [moving]);
  const { crane, box } = craneFrame(calm ? STILL : tick);
  return (
    <div className={css.crane} aria-hidden="true">
      <pre>{crane}</pre>
      <pre>{box}</pre>
    </div>
  );
}
