/** The agents someone has connected: who they are, whether they answer, and everything to change. */
import { ArrowSquareIn, DotsThree } from '@phosphor-icons/react';
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { type AgentKindInfo, AppError, type ConnectedAgent, type Detected } from '../../../shared';
import { api } from '../../api';
import { useAgents } from '../../state/agents';
import { changeSettings, useSettings } from '../../state/settings';
import { askPerson, Button, cx, Menu, type MenuItem, Select, TextField, toastError, Working } from '../../ui';
import css from './Agents.module.css';
import { About, HelloLine, intoView, Plugged } from './Parts';
import { connect, forgetHello, freeName, openSignIn, sayHello, useConnect } from './store';

/** Color names, because a row of colors says nothing out loud. */
const COLORS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];

/** How it gets in, in a few words. */
export function accountOf(
  agent: ConnectedAgent,
  info: AgentKindInfo | undefined,
  detected?: Detected,
): string {
  if (info?.connect === 'practice') return 'Follows a script';
  if (info?.connect === 'api-key') {
    const provider = info.keyProviders?.find((p) => p.id === agent.provider);
    if (agent.address) return `At ${agent.address.replace(/^https?:\/\//, '')}`;
    return `With your ${provider?.name ?? 'own'} key`;
  }
  if (info && !info.install) return agent.address ?? '';
  if (agent.auth === 'api-key') return `With your ${info?.takesKey?.name ?? 'API key'}`;
  if (agent.profileFolder) return 'A separate sign-in';
  if (detected?.signedInWith === 'plan') return 'Signed in with your plan';
  if (detected?.signedInWith === 'api-key') return 'Signed in with an API key';
  return "This computer's sign-in";
}

export function Connected() {
  const agents = useAgents((s) => s.connected);
  if (agents.length === 0) return null;
  return (
    <ul className={cx(css.list, css.connected)} aria-label="Connected agents">
      {agents.map((agent) => (
        <AgentRow key={agent.id} agent={agent} />
      ))}
    </ul>
  );
}

type Open = 'change' | 'key' | 'account' | 'about' | null;

/** `brief` is for setup and the dialog, where it only has to say that it's in. */
export function AgentRow({ agent, brief = false }: { agent: ConnectedAgent; brief?: boolean }) {
  const info = useAgents((s) => s.catalog.find((c) => c.kind === agent.kind));
  const detected = useConnect((s) => s.found[agent.kind]);
  const looked = useConnect((s) => s.looked);
  const hello = useConnect((s) => s.hello[agent.id]);
  const first = useSettings((s) => s.agents.defaultAgentId);
  const several = useAgents((s) => s.connected.length > 1);
  const [open, setOpen] = useState<Open>(null);
  const dots = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(null);
    dots.current?.focus();
  };

  const program = Boolean(info?.install);
  const gone = program && looked && !detected?.found;
  // Only the computer's own sign-in can be known without asking the agent something.
  const signedOut =
    program && agent.auth === 'own-sign-in' && !agent.profileFolder && detected?.signedIn === 'no';
  const failed = hello?.ok === false;
  const isFirst = first === agent.id;

  const disconnect = async () => {
    const answer = await askPerson({
      title: `Disconnect ${agent.name}?`,
      text: agent.profileFolder
        ? "Its conversations end, and this account's separate sign-in is removed from this computer. The program itself stays."
        : agent.hasKey
          ? 'Its conversations end, and the saved key is removed from this computer.'
          : 'Its conversations end. The program and its sign-in stay as they are.',
      yes: 'Disconnect',
      danger: true,
    });
    if (answer !== 'yes') return;
    try {
      await api.agents.disconnect(agent.id);
      forgetHello(agent.id);
      if (isFirst) await changeSettings({ agents: { defaultAgentId: null } });
    } catch (error) {
      toastError(error);
    }
  };
  const items: MenuItem[] = [
    { label: 'Change', run: () => setOpen('change') },
    ...(several && !isFirst
      ? [
          {
            label: 'Use this one first',
            run: () => void changeSettings({ agents: { defaultAgentId: agent.id } }).catch(toastError),
          },
        ]
      : []),
    ...(program && agent.auth === 'own-sign-in' && !gone
      ? [{ label: 'Sign in again', run: () => openSignIn(agent) }]
      : []),
    ...(program && info?.accounts === 'many'
      ? [{ label: 'Add another account', run: () => setOpen('account') }]
      : []),
    ...(program ? [{ label: 'What its maker allows', run: () => setOpen('about') }] : []),
    'divider',
    { label: 'Disconnect', danger: true, run: () => void disconnect() },
  ];
  const facts = [
    info && !agent.name.toLowerCase().startsWith(info.name.toLowerCase()) && info.connect !== 'api-key'
      ? info.name
      : null,
    gone || signedOut ? null : accountOf(agent, info, detected),
    agent.model ? `Model ${agent.model}` : null,
    isFirst && several ? 'Used first' : null,
  ].filter(Boolean);
  return (
    <li className={css.line} data-agent={agent.id}>
      <span
        className={css.socket}
        data-plugged={!gone && !signedOut && !failed}
        style={{ color: `var(--agent-${agent.color})` }}
        aria-hidden="true"
      />
      <div className={css.what}>
        <strong>{agent.name}</strong>
        <span className={css.facts}>
          {facts.map((fact) => (
            <span key={fact as string}>{fact}</span>
          ))}
          {gone && <span className={css.trouble}>{info?.name} isn't on this computer anymore</span>}
          {signedOut && <span className={css.trouble}>Not signed in</span>}
        </span>
      </div>
      <div className={css.act}>
        {signedOut ? (
          <Button onClick={() => openSignIn(agent)} aria-label={`Sign in to ${agent.name}`}>
            Sign in
          </Button>
        ) : brief ? (
          !gone && !failed && <Plugged />
        ) : (
          !gone && (
            <Button
              disabled={hello?.busy}
              onClick={() => sayHello(agent)}
              aria-label={`Say hello to ${agent.name}`}
            >
              Say hello
            </Button>
          )
        )}
        <Menu items={items} align="end">
          <button ref={dots} type="button" className={css.dots} aria-label={`More for ${agent.name}`}>
            <DotsThree size={18} weight="bold" aria-hidden="true" />
          </button>
        </Menu>
      </div>
      <HelloLine agent={agent} onKey={() => setOpen('key')} again={brief} />
      {(open === 'change' || open === 'key') && (
        <Change agent={agent} info={info} toKey={open === 'key'} onClose={close} />
      )}
      {open === 'account' && info && <OtherAccount info={info} onClose={close} />}
      {open === 'about' && info && (
        <div ref={intoView} className={css.about}>
          <About info={info} />
          <div className={css.formButtons}>
            <Button look="quiet" onClick={close}>
              Close
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

/** These forms open from a menu, which first hands the keyboard back to its button. */
function useFirstField(which = 'input') {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      // Someone quick may be typing already.
      if (!form.current?.contains(document.activeElement)) {
        form.current?.querySelector<HTMLInputElement>(which)?.focus();
      }
      intoView(form.current);
    }, 40);
    return () => clearTimeout(timer);
  }, [which]);
  return form;
}

/** Name, color, model, and the key or address when it has one. */
function Change({
  agent,
  info,
  toKey,
  onClose,
}: {
  agent: ConnectedAgent;
  info: AgentKindInfo | undefined;
  /** Opened because the key was refused, so that's where to start. */
  toKey: boolean;
  onClose: () => void;
}) {
  const form = useFirstField(toKey ? 'input[type="password"]' : 'input');
  const [name, setName] = useState(agent.name);
  const [color, setColor] = useState(agent.color);
  const [model, setModel] = useState(agent.model ?? '');
  const [address, setAddress] = useState(agent.address ?? '');
  const [key, setKey] = useState('');
  const [problem, setProblem] = useState('');
  const practice = info?.connect === 'practice';
  const ownKey = info?.connect === 'api-key';
  const takesKey = ownKey || agent.auth === 'api-key';

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return setProblem('It needs a name.');
    try {
      await api.agents.update(agent.id, {
        name: name.trim(),
        color,
        ...(practice ? {} : { model: model || undefined }),
        ...(agent.address !== undefined && address.trim() ? { address: address.trim() } : {}),
        ...(key.trim() ? { key: key.trim() } : {}),
      });
      setKey('');
      // What it said before was about the old key or place.
      if (key.trim() || address.trim() !== (agent.address ?? '')) forgetHello(agent.id);
      onClose();
    } catch (error) {
      const hint = error instanceof AppError ? error.hint : undefined;
      setProblem(
        [error instanceof Error ? error.message : 'That did not work.', hint].filter(Boolean).join(' '),
      );
    }
  };
  return (
    <form ref={form} className={css.form} onSubmit={save} noValidate>
      <TextField
        label="Name"
        value={name}
        maxLength={40}
        onChange={(e) => {
          setName(e.target.value);
          setProblem('');
        }}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      />
      <Colors value={color} onChange={setColor} />
      {!practice && <ModelPicker agent={agent} value={model} onChange={setModel} />}
      {agent.address !== undefined && (
        <TextField
          label={ownKey ? 'Address' : 'Command that starts it'}
          code
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
      )}
      {takesKey && (
        <TextField
          label={agent.hasKey ? 'New key' : 'Key'}
          type="password"
          code
          value={key}
          placeholder={agent.hasKey ? 'Leave empty to keep the one you have' : ''}
          onChange={(e) => setKey(e.target.value)}
        />
      )}
      {problem && (
        <p className={css.problem} role="alert">
          {problem}
        </p>
      )}
      <div className={css.formButtons}>
        <Button look="primary" type="submit">
          Save changes
        </Button>
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Colors({ value, onChange }: { value: number; onChange: (color: number) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (value + step + COLORS.length) % COLORS.length;
    onChange(next);
    row.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <div className={css.pick}>
      <span id="agent-color">Color</span>
      <div ref={row} className={css.colors} role="radiogroup" aria-labelledby="agent-color" onKeyDown={move}>
        {COLORS.map((name, index) => (
          // biome-ignore lint/a11y/useSemanticElements: a real radio can't be drawn as a square everywhere
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={index === value}
            aria-label={`${name} color`}
            tabIndex={index === value ? 0 : -1}
            style={{ color: `var(--agent-${index})` }}
            onClick={() => onChange(index)}
          />
        ))}
      </div>
    </div>
  );
}

/** The program or provider says which models there are, so the list is asked for when it's needed. */
function ModelPicker({
  agent,
  value,
  onChange,
}: {
  agent: ConnectedAgent;
  value: string;
  onChange: (model: string) => void;
}) {
  const [models, setModels] = useState<Array<{ id: string; name: string }> | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let gone = false;
    api.agents.models(agent.id).then(
      (list) => !gone && setModels(list),
      (error) =>
        !gone && setProblem(error instanceof Error ? error.message : "It didn't say which models it has."),
    );
    return () => {
      gone = true;
    };
  }, [agent.id]);
  if (problem) return <p className={css.quiet}>Models can't be listed: {problem}</p>;
  if (!models) return <Working kind="read" label={`Asking ${agent.name} which models it has`} />;
  if (models.length === 0) return null;
  const usual = models.some((m) => m.id === 'default') ? [] : [{ value: '', label: 'Its usual one' }];
  const listed = models.map((m) => ({ value: m.id, label: m.name }));
  if (value && !models.some((m) => m.id === value))
    listed.unshift({ value, label: `${value}, not on the list` });
  return (
    <div className={css.pick}>
      <span>Model</span>
      <Select
        label="Model"
        // An empty value means "nothing picked" to the select, so it gets a word of its own.
        value={value || (usual.length > 0 ? 'usual' : 'default')}
        options={[...usual.map((u) => ({ ...u, value: 'usual' })), ...listed]}
        onChange={(next) => onChange(next === 'usual' || next === 'default' ? '' : next)}
      />
    </div>
  );
}

/** A second sign-in of the same program, for keeping work and personal apart. */
export function OtherAccount({ info, onClose }: { info: AgentKindInfo; onClose: () => void }) {
  const form = useFirstField();
  const [name, setName] = useState(() => freeName(`${info.name}, work`));
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const agent = await connect({
        kind: info.kind,
        name: name.trim() || info.name,
        auth: 'own-sign-in',
        separateProfile: true,
      });
      onClose();
      openSignIn(agent, true);
    } catch (error) {
      toastError(error);
      setBusy(false);
    }
  };
  return (
    <form ref={form} className={css.form} onSubmit={submit}>
      <p>
        This account gets its own sign-in and settings, apart from the one you have. It's meant for keeping
        work and personal separate. Agents never switch accounts by themselves, also not when one reaches its
        limit.
      </p>
      <TextField
        label="What to call it"
        value={name}
        maxLength={40}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      />
      <div className={css.formButtons}>
        <Button look="primary" type="submit" disabled={busy} icon={ArrowSquareIn}>
          Sign in
        </Button>
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
