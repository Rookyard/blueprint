import { useEffect, useState } from 'react';
import type { Allowance } from '../../../shared';
import { api } from '../../api';
import { useAgents } from '../../state/agents';
import { Button, Dialog, toastError, When } from '../../ui';
import css from './Allowed.module.css';
import { agentName } from './Rows';

/** Everything the person said yes to for good in this project, with a way to take it back. */
export function AllowedDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [list, setList] = useState<Allowance[] | null>(null);
  const connected = useAgents((s) => s.connected);
  useEffect(() => {
    if (open) api.agents.allowances().then(setList).catch(toastError);
  }, [open]);
  const takeBack = async (id: string) => {
    await api.agents.takeBack(id);
    setList((now) => now?.filter((a) => a.id !== id) ?? null);
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="What you always allow"
      art="allow"
      text={
        list?.length === 0
          ? 'Nothing yet. When an agent asks for something, you can say "always", and it shows up here.'
          : 'Agents do these in this project without asking again.'
      }
      actions={<Button onClick={onClose}>Close</Button>}
    >
      {list && list.length > 0 && (
        <ul className={css.list}>
          {list.map((a) => (
            <li key={a.id}>
              <div>
                <p>{a.label}</p>
                <small>
                  {agentName(connected.find((c) => c.id === a.agentId))}, <When at={a.at} />
                </small>
              </div>
              <Button onClick={() => takeBack(a.id).catch(toastError)}>Ask me again</Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
