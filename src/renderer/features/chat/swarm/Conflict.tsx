import { useEffect, useState } from 'react';
import { hasMarks } from '../../../../core/agents/swarm/marks';
import type { Conflict, Swarm, SwarmMember } from '../../../../shared';
import { baseName } from '../../../../shared';
import { api } from '../../../api';
import { useAgents } from '../../../state/agents';
import { Button, Dialog, toastError } from '../../../ui';
import { DiffView } from '../../editor/public';
import { agentName } from '../Rows';
import css from './Swarm.module.css';

/** Both versions of a file two sides changed, and what to do about it. */
export function ConflictDialog({
  swarm,
  member,
  path,
  onClose,
}: {
  swarm: Swarm;
  member: SwarmMember;
  path: string;
  onClose: () => void;
}) {
  const [both, setBoth] = useState<Conflict | null>(null);
  const [busy, setBusy] = useState(false);
  const name = useAgents((s) => agentName(s.connected.find((a) => a.id === member.agentId)));
  const sessionId = member.sessionId ?? '';
  useEffect(() => {
    api.agents.conflict(swarm.id, sessionId, path).then(setBoth).catch(toastError);
  }, [swarm.id, sessionId, path]);
  const settle = (keep: 'project' | 'agent' | 'ask') => {
    setBusy(true);
    api.agents
      .settleConflict(swarm.id, sessionId, path, keep)
      .then(onClose)
      .catch(toastError)
      .finally(() => setBusy(false));
  };
  const canAsk = both?.project != null && both.agent != null;
  // It was asked to put them together, and stopped before it was done.
  const halfway = hasMarks(both?.agent);
  return (
    <Dialog
      open
      onClose={onClose}
      className={css.wide}
      title={`Two versions of ${baseName(path)}`}
      art="clash"
      text={
        both && both.project === null
          ? `The project doesn't have this file as text anymore. ${name} changed it.`
          : both && both.agent === null
            ? `${name} removed this file, and it changed in the project since.`
            : halfway
              ? `${name} was putting both versions together and didn't finish. The places that clash are still marked.`
              : `The project and ${name} both changed the same lines. The timeline keeps the project's version, also when you use the agent's.`
      }
      actions={
        <>
          <Button look="quiet" disabled={busy} onClick={onClose}>
            Decide later
          </Button>
          <Button disabled={busy} onClick={() => settle('project')}>
            Keep the project's
          </Button>
          {!halfway && (
            <Button disabled={busy} onClick={() => settle('agent')}>
              {both?.agent === null ? 'Remove it' : "Use the agent's"}
            </Button>
          )}
          {canAsk && (
            <Button look="primary" disabled={busy} onClick={() => settle('ask')}>
              Ask {name} to join them
            </Button>
          )}
        </>
      }
    >
      <div className={css.sides} aria-hidden="true">
        <span>In the project</span>
        <span>By {name}</span>
      </div>
      <div className={css.compare}>
        {both && <DiffView path={path} before={both.project} after={both.agent} layout="side-by-side" fold />}
      </div>
    </Dialog>
  );
}
