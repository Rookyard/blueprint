import { type FormEvent, useId, useState } from 'react';
import type { AgentKindInfo, ConnectedAgent } from '../../../shared';
import { AppError, system } from '../../../shared';
import { Button, Select, TextField } from '../../ui';
import css from './Agents.module.css';
import { WebLink } from './Copy';
import { connect } from './store';

/** Takes an API key: for the app's own agent with any provider, or for a program that accepts one. */
export function KeyForm({
  info,
  onConnected,
  onCancel,
}: {
  info: AgentKindInfo;
  onConnected: (agent: ConnectedAgent) => void;
  onCancel: () => void;
}) {
  const providers = info.keyProviders ?? [];
  const [providerId, setProviderId] = useState(providers[0]?.id);
  const provider = providers.find((p) => p.id === providerId);
  const [key, setKey] = useState('');
  const [address, setAddress] = useState('');
  const [problem, setProblem] = useState<{ field: 'key' | 'address' | 'all'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const where = useId();
  const page = provider ? provider.keysPage : info.takesKey?.keysPage;
  const needsKey = provider ? provider.needsKey : true;
  const usual = provider?.usualAddress ?? '';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const clean = key.trim();
    const place = address.trim() || usual;
    if (needsKey && !clean) return setProblem({ field: 'key', text: 'Paste your key here first.' });
    if (provider?.customAddress && !place) {
      return setProblem({ field: 'address', text: 'Type where the server is, like localhost:8080.' });
    }
    setBusy(true);
    setProblem(null);
    try {
      const agent = await connect({
        kind: info.kind,
        name: provider ? (provider.id === 'custom' ? 'My server' : provider.name.split(',')[0]!) : info.name,
        auth: clean ? 'api-key' : 'none',
        ...(provider ? { provider: provider.id } : {}),
        ...(provider?.customAddress ? { address: place } : {}),
        ...(clean ? { key: clean } : {}),
      });
      // Out of the form's memory as soon as it's stored.
      setKey('');
      onConnected(agent);
    } catch (error) {
      const text = error instanceof Error ? error.message : 'That did not work.';
      const hint = error instanceof AppError ? error.hint : undefined;
      setProblem({ field: 'all', text: [text, hint].filter(Boolean).join(' ') });
      setBusy(false);
    }
  };
  return (
    <form className={css.form} onSubmit={submit} aria-describedby={where} noValidate>
      {providers.length > 0 && (
        <div className={css.pick}>
          <span>Provider</span>
          <Select
            label="Provider"
            value={providerId}
            options={providers.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(next) => {
              setProviderId(next);
              setAddress('');
              setProblem(null);
            }}
          />
        </div>
      )}
      {provider?.customAddress && (
        <TextField
          label="Address"
          code
          value={address}
          placeholder={usual || 'https://models.example.com/v1'}
          onChange={(e) => setAddress(e.target.value)}
          problem={problem?.field === 'address' ? problem.text : undefined}
        />
      )}
      <TextField
        autoFocus
        label={provider ? (needsKey ? 'Key' : 'Key, if it needs one') : (info.takesKey?.name ?? 'Key')}
        type="password"
        code
        value={key}
        onChange={(e) => setKey(e.target.value)}
        problem={problem?.field === 'key' ? problem.text : undefined}
        help={
          page ? (
            <WebLink to={page}>{needsKey ? 'Where to get one' : 'About this server'}</WebLink>
          ) : undefined
        }
      />
      <p id={where} className={css.quiet}>
        {needsKey
          ? `The key is encrypted by ${system.keeper} and stays on this computer. It only goes to the provider, and they charge you for what you use.`
          : 'Your code goes to this server and nowhere else.'}
      </p>
      {problem?.field === 'all' && (
        <p className={css.problem} role="alert">
          {problem.text}
        </p>
      )}
      <div className={css.formButtons}>
        <Button look="primary" type="submit" disabled={busy}>
          Connect
        </Button>
        <Button look="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
