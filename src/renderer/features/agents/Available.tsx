/** Agents that aren't connected yet: found ones first, then how to get the others. */
import { ArrowClockwise, CaretDown, CaretRight, Check, Info } from '@phosphor-icons/react';
import { useEffect, useId, useState } from 'react';
import { type AgentKindInfo, type ConnectedAgent, type Detected, PRODUCT } from '../../../shared';
import { useAgents } from '../../state/agents';
import { Button, cx, IconButton, TextField, toastError, Working } from '../../ui';
import css from './Agents.module.css';
import { CommandLine, WebLink } from './Copy';
import { KeyForm } from './KeyForm';
import { connect, lookAround, openSignIn, sayHello, useConnect } from './store';

/** What the app is sure of, in the words of someone looking at the shelf. */
export function describe(detected: Detected | undefined): string {
  if (!detected?.found) return "Isn't on this computer";
  if (detected.problem) return detected.problem;
  if (detected.signedIn === 'no') return 'Found, but not signed in';
  if (detected.signedIn === 'yes') {
    if (detected.signedInWith === 'plan') return 'Found, signed in with your plan';
    if (detected.signedInWith === 'api-key') return 'Found, signed in with an API key';
    return 'Found and signed in';
  }
  return detected.version ? `Found, version ${detected.version}` : 'Found';
}

export function Available({
  calm,
  practice,
  onConnected,
}: {
  /** Setup: only what helps someone get going. */
  calm: boolean;
  practice: boolean;
  onConnected?: (agent: ConnectedAgent) => void;
}) {
  const catalog = useAgents((s) => s.catalog);
  const connected = useAgents((s) => s.connected);
  const { found, looking, looked } = useConnect();
  const [more, setMore] = useState<boolean | null>(null);
  useEffect(() => {
    lookAround().catch(toastError);
  }, []);

  const installed = catalog.filter((a) => a.connect === 'installed' && a.install);
  const here = installed.filter((a) => found[a.kind]?.found);
  const elsewhere = installed.filter((a) => !found[a.kind]?.found);
  const waiting = here.filter((a) => !connected.some((c) => c.kind === a.kind));
  // The first one that's ready is the obvious thing to do, so it gets the strong button.
  const first =
    connected.length === 0 ? waiting.find((a) => found[a.kind]?.signedIn !== 'no')?.kind : undefined;
  const own = catalog.find((a) => a.connect === 'api-key');
  const custom = catalog.find((a) => a.connect === 'installed' && !a.install);
  const pretend = practice ? catalog.find((a) => a.connect === 'practice') : undefined;
  const open = more ?? (looked && here.length === 0);

  if (!looked) {
    return (
      <div className={css.looking}>
        <Working kind="read" label="Looking for coding agents on this computer" />
      </div>
    );
  }
  return (
    <div className={css.available}>
      {here.length === 0 && (
        <p className={css.lead}>
          No coding agent was found on this computer. Get one below, use an API key, or both.
        </p>
      )}
      <ul className={css.list}>
        {here.map((info) => (
          <Found
            key={info.kind}
            info={info}
            detected={found[info.kind] as Detected}
            strong={info.kind === first}
            onConnected={onConnected}
          />
        ))}
        {own && (
          <WithKey
            info={own}
            strong={here.length === 0 && connected.length === 0}
            onConnected={onConnected}
          />
        )}
        {pretend && <Practice info={pretend} onConnected={onConnected} />}
        {!calm && custom && <OwnCommand info={custom} onConnected={onConnected} />}
      </ul>
      <div className={css.moreLine}>
        <Button
          look="quiet"
          icon={open ? CaretDown : CaretRight}
          aria-expanded={open}
          onClick={() => setMore(!open)}
        >
          {here.length === 0 ? 'Get a coding agent' : 'Get another one'}
        </Button>
        {looking ? (
          <Working kind="read" label="Looking" />
        ) : (
          <Button look="quiet" icon={ArrowClockwise} onClick={() => lookAround().catch(toastError)}>
            Look again
          </Button>
        )}
      </div>
      {open && (
        <ul className={cx(css.list, css.shop)}>
          {elsewhere.map((info) => (
            <Missing key={info.kind} info={info} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** One line on the board: a socket, a name, what we know, and what to do. */
function Line({
  name,
  text,
  plugged,
  color,
  trouble,
  action,
  children,
}: {
  name: string;
  text: string;
  plugged?: boolean;
  color?: number;
  trouble?: boolean;
  action: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <li className={css.line}>
      <span
        className={css.socket}
        data-plugged={plugged}
        style={color === undefined ? undefined : { color: `var(--agent-${color})` }}
        aria-hidden="true"
      />
      <div className={css.what}>
        <strong>{name}</strong>
        <span className={cx(trouble && css.trouble)}>{text}</span>
      </div>
      <div className={css.act}>{action}</div>
      {children && <div className={css.under}>{children}</div>}
    </li>
  );
}
const Plugged = () => (
  <span className={css.plugged}>
    <Check size={14} weight="bold" aria-hidden="true" />
    Connected
  </span>
);

function Found({
  info,
  detected,
  strong,
  onConnected,
}: {
  info: AgentKindInfo;
  detected: Detected;
  strong: boolean;
  onConnected?: (agent: ConnectedAgent) => void;
}) {
  const agent = useAgents((s) => s.connected.find((c) => c.kind === info.kind));
  const [open, setOpen] = useState<'about' | 'key' | null>(null);
  const [busy, setBusy] = useState(false);
  const about = useId();

  const go = async () => {
    setBusy(true);
    try {
      const made = await connect({ kind: info.kind, name: info.name, auth: 'own-sign-in' });
      if (detected.signedIn === 'no') return openSignIn(made, true);
      onConnected?.(made);
      // It can't be asked whether it's signed in, so the only way to know is to say hello.
      if (detected.signedIn === 'unknown') void sayHello(made);
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  const signedOut = detected.signedIn === 'no';
  return (
    <Line
      name={info.name}
      text={describe(detected)}
      trouble={signedOut || Boolean(detected.problem)}
      plugged={Boolean(agent)}
      color={agent?.color}
      action={
        <>
          <IconButton
            icon={Info}
            label={`What ${info.name} needs and allows`}
            aria-expanded={open !== null}
            aria-controls={about}
            onClick={() => setOpen(open ? null : 'about')}
          />
          {agent ? (
            <Plugged />
          ) : (
            <Button
              look={strong ? 'primary' : 'plain'}
              disabled={busy}
              onClick={go}
              aria-label={`${signedOut ? 'Sign in to' : 'Connect'} ${info.name}`}
            >
              {signedOut ? 'Sign in' : 'Connect'}
            </Button>
          )}
        </>
      }
    >
      {open && (
        <div id={about} className={css.about}>
          {open === 'key' ? (
            <KeyForm
              info={info}
              onCancel={() => setOpen('about')}
              onConnected={(made) => {
                setOpen(null);
                onConnected?.(made);
                void sayHello(made);
              }}
            />
          ) : (
            <About info={info} onKey={agent ? undefined : () => setOpen('key')} />
          )}
        </div>
      )}
      {agent && <HelloLine agent={agent} />}
    </Line>
  );
}

/** Who makes it, what it costs in kind, and what its maker allows, in plain words. */
export function About({ info, onKey }: { info: AgentKindInfo; onKey?: () => void }) {
  return (
    <>
      <p>
        By {info.maker}. {info.needs}
      </p>
      {info.terms && (
        <p>
          {info.terms.summary} <WebLink to={info.terms.source}>Read it yourself</WebLink>
        </p>
      )}
      <p>
        {PRODUCT.name} runs your own copy of {info.name} with its own sign-in, and never reads that sign-in.
      </p>
      {onKey && info.takesKey && (
        <div>
          <Button onClick={onKey}>Use an API key instead</Button>
        </div>
      )}
    </>
  );
}

function Missing({ info }: { info: AgentKindInfo }) {
  const [open, setOpen] = useState(false);
  const looking = useConnect((s) => s.looking);
  const id = useId();
  return (
    <Line
      name={info.name}
      text={`By ${info.maker}`}
      action={
        <Button
          look="quiet"
          aria-expanded={open}
          aria-controls={id}
          aria-label={`How to get ${info.name}`}
          onClick={() => setOpen(!open)}
        >
          How to get it
        </Button>
      }
    >
      {open && info.install && (
        <div id={id} className={css.about}>
          <p>Open PowerShell, paste this and press Enter:</p>
          <CommandLine command={info.install.command} />
          <p>
            That's the command from <WebLink to={info.install.docs}>its own instructions</WebLink>.{' '}
            {info.needs}
          </p>
          <div className={css.formButtons}>
            <Button icon={ArrowClockwise} disabled={looking} onClick={() => lookAround().catch(toastError)}>
              It's installed, look again
            </Button>
          </div>
        </div>
      )}
    </Line>
  );
}

function WithKey({
  info,
  strong,
  onConnected,
}: {
  info: AgentKindInfo;
  strong: boolean;
  onConnected?: (agent: ConnectedAgent) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Line
      name={info.name}
      text="Anthropic, OpenAI, Google, OpenRouter, or a model on this computer"
      action={
        <Button
          look={strong ? 'primary' : 'plain'}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          aria-label="Add a key"
        >
          Add a key
        </Button>
      }
    >
      {open && (
        <KeyForm
          info={info}
          onCancel={() => setOpen(false)}
          onConnected={(agent) => {
            setOpen(false);
            onConnected?.(agent);
            void sayHello(agent);
          }}
        />
      )}
    </Line>
  );
}

function Practice({
  info,
  onConnected,
}: {
  info: AgentKindInfo;
  onConnected?: (agent: ConnectedAgent) => void;
}) {
  const agent = useAgents((s) => s.connected.find((c) => c.kind === info.kind));
  return (
    <Line
      name={info.name}
      text="Follows a script in the practice project. No account needed"
      plugged={Boolean(agent)}
      color={agent?.color}
      action={
        agent ? (
          <Plugged />
        ) : (
          <Button
            aria-label={`Connect ${info.name}`}
            onClick={() =>
              connect({ kind: info.kind, name: info.name, auth: 'none' }).then(onConnected, toastError)
            }
          >
            Connect
          </Button>
        )
      }
    />
  );
}

function OwnCommand({
  info,
  onConnected,
}: {
  info: AgentKindInfo;
  onConnected?: (agent: ConnectedAgent) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [problem, setProblem] = useState('');
  return (
    <Line
      name={info.name}
      text="Any program that speaks the Agent Client Protocol"
      action={
        <Button
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          aria-label="Add another agent by its command"
        >
          Add
        </Button>
      }
    >
      {open && (
        <form
          className={css.form}
          onSubmit={(event) => {
            event.preventDefault();
            if (!command.trim()) return setProblem('Type the command that starts it, like my-agent acp.');
            connect({
              kind: info.kind,
              name: name.trim() || command.trim().split(/\s/)[0] || info.name,
              auth: 'none',
              address: command.trim(),
            }).then((agent) => {
              setOpen(false);
              setCommand('');
              setName('');
              onConnected?.(agent);
            }, toastError);
          }}
        >
          <TextField label="Name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <TextField
            label="Command that starts it"
            code
            value={command}
            placeholder="my-agent acp"
            problem={problem || undefined}
            onChange={(e) => {
              setCommand(e.target.value);
              setProblem('');
            }}
          />
          <p className={css.warning}>
            {info.terms?.summary}{' '}
            {info.terms && <WebLink to={info.terms.source}>Agents that work this way</WebLink>}
          </p>
          <div className={css.formButtons}>
            <Button look="primary" type="submit">
              Connect
            </Button>
            <Button look="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Line>
  );
}

/** What came of the last hello, and the way to put it right. */
export function HelloLine({ agent, onKey }: { agent: ConnectedAgent; onKey?: () => void }) {
  const hello = useConnect((s) => s.hello[agent.id]);
  if (!hello) return null;
  if (hello.busy) {
    return (
      <div className={css.hello}>
        <Working label={`Saying hello to ${agent.name}`} />
      </div>
    );
  }
  const canSignIn = hello.fix === 'sign-in' && agent.auth === 'own-sign-in';
  const canChangeKey = hello.fix === 'key' && onKey;
  const hint =
    hello.fix === 'sign-in' ? (canSignIn ? '' : 'Sign in to it in a terminal, then try again.') : hello.hint;
  return (
    <div className={css.hello} role="status">
      <p className={cx(hello.ok ? 'voice' : css.trouble, 'selectable')}>
        {hello.message}
        {!hello.ok && hint && <span> {hint}</span>}
      </p>
      {canSignIn && <Button onClick={() => openSignIn(agent)}>Sign in</Button>}
      {canChangeKey && <Button onClick={onKey}>Change the key</Button>}
      {!hello.ok && !canSignIn && !canChangeKey && <Button onClick={() => sayHello(agent)}>Try again</Button>}
    </div>
  );
}
