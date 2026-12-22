import { useEffect, useState } from 'react';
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
  return (
    <Dialog
      open
      onClose={onClose}
      className={css.wide}
      title={`Two versions of ${baseName(path)}`}
      text={
        both && both.project === null
          ? `The project doesn't have this file as text anymore. ${name} changed it.`
          : both && both.agent === null
            ? `${name} removed this file, and it changed in the project since.`
            : `The project and ${name} both changed the same lines. Whatever you pick, the timeline keeps the other one.`
      }
      actions={
        <>
          <Button look="quiet" disabled={busy} onClick={onClose}>
            Decide later
          </Button>
          <Button disabled={busy} onClick={() => settle('project')}>
            Keep the project's
          </Button>
          <Button disabled={busy} onClick={() => settle('agent')}>
            {both?.agent === null ? 'Remove it' : `Use ${name}'s`}
          </Button>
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
        <span>{name}'s</span>
      </div>
      <div className={css.compare}>
        {both && (
          <DiffView path={path} before={both.project} after={both.agent} layout="side-by-side" fold />
        )}
      </div>
    </Dialog>
  );
}
