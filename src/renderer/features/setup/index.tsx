/** v0. Owned by the `setup` area. */
import { useState } from 'react';
import { changeSettings } from '../../state/settings';
import { Button, TextField } from '../../ui';

export function Setup({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  return (
    <form
      style={{ maxWidth: 360, margin: '20vh auto', display: 'grid', gap: 16 }}
      onSubmit={async (e) => {
        e.preventDefault();
        await changeSettings({ name, setupDone: true });
        onDone();
      }}
    >
      <h1>What should we call you?</h1>
      <TextField label="Your name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <Button look="primary" size="l" type="submit">
        Continue
      </Button>
    </form>
  );
}
