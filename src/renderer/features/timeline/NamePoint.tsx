/** A small dialog to give a point a name. */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import type { Moment } from '../../../shared';
import { Button, Dialog, TextField } from '../../ui';
import { setPinned } from './actions';

const useNaming = create<{ moment: Moment | null }>(() => ({ moment: null }));
export const nameMoment = (moment: Moment) => useNaming.setState({ moment });

export function NamePoint() {
  const moment = useNaming((s) => s.moment);
  const [name, setName] = useState('');
  useEffect(() => {
    if (moment) setName(moment.label === 'Saved by hand' ? '' : (moment.label ?? ''));
  }, [moment]);
  const close = () => useNaming.setState({ moment: null });
  const save = () => {
    if (moment) void setPinned(moment, true, name);
    close();
  };
  return (
    <Dialog
      open={moment !== null}
      onClose={close}
      title="Name this point"
      text="It gets a flag on the line and is never cleaned up."
      actions={
        <>
          <Button look="quiet" onClick={close}>
            Cancel
          </Button>
          <Button look="primary" onClick={save} disabled={name.trim() === ''}>
            Save the name
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) save();
        }}
      >
        <TextField
          label="Name"
          value={name}
          maxLength={80}
          placeholder="Before the big rewrite"
          onChange={(e) => setName(e.target.value)}
        />
      </form>
    </Dialog>
  );
}
