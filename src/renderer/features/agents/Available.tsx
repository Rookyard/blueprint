/** Agents that aren't connected yet: found ones first, then how to get the others. */
import { ArrowClockwise, CaretDown, CaretRight, Info } from '@phosphor-icons/react';
import { useEffect, useId, useRef, useState } from 'react';
import type { AgentKindInfo, ConnectedAgent, Detected } from '../../../shared';
import { PRODUCT } from '../../../shared';
import { useAgents } from '../../state/agents';
import { useProject } from '../../state/project';
import { Button, cx, IconButton, TextField, toastError, Working } from '../../ui';
import css from './Agents.module.css';
import { AgentRow, OtherAccount } from './Connected';
import { WebLink } from './Copy';
import { Missing, PickButton, WhereItLooked } from './Get';
import { KeyForm } from './KeyForm';
import { About, Line } from './Parts';
import { connect, forgetPick, lookAround, openSignIn, sayHello, useConnect } from './store';

/** What the app is sure of, in the words of someone looking at the shelf. */
export function describe(detected: Detected | undefined): string {
  if (!detected?.found) return "Isn't on this computer";
  if (detected.problem) return detected.problem;
  const where =
    detected.from === 'picked'
      ? 'The one you picked'
      : detected.from === 'desktop-app' && detected.desktopApp
        ? `Came with the ${detected.desktopApp.name} app`
        : 'Found';
  if (detected.signedIn === 'no') return `${where}, but not signed in`;
  if (detected.signedIn === 'yes') {
    if (detected.signedInWith === 'plan') return `${where}, signed in with your plan`;
    if (detected.signedInWith === 'api-key') return `${where}, signed in with an API key`;
    return `${where} and signed in`;
  }
  return detected.version ? `${where}, version ${detected.version}` : where;
}

/** What to say when there's nothing to connect yet, but there's a way on. */
function lead(apps: string[]): string {
  if (apps.length === 0) {
    return `${PRODUCT.name} didn't find a coding agent it can use yet. Get one below, point at one you have, or use an API key.`;
  }
  const names = new Intl.ListFormat('en').format(apps);
  return apps.length === 1
    ? `The ${names} app is here, but the program ${PRODUCT.name} needs isn't yet. That's one step.`
    : `The ${names} apps are here, but the programs ${PRODUCT.name} needs aren't yet. That's one step each.`;
}

/** How many agents to get are shown in setup before asking for the rest. */
const FEW = 3;

export function Available({
  mode,
  practice,
  onConnected,
}: {
  /**
   * `setup` has only what helps someone get going, `dialog` has everything, and `settings` leaves out
   * what's connected, because that has its own list there.
   */
  mode: 'setup' | 'dialog' | 'settings';
  practice: boolean;
  onConnected?: (agent: ConnectedAgent) => void;
}) {
  const catalog = useAgents((s) => s.catalog);
  const connected = useAgents((s) => s.connected);
  const isPreview = useProject((s) => s.app.isPreview);
  const { found, looking, looked, fresh } = useConnect();
  const [more, setMore] = useState<boolean | null>(null);
  const [all, setAll] = useState(mode !== 'setup');
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    lookAround().catch(toastError);
  }, []);

  const made = (agent: ConnectedAgent) => {
    onConnected?.(agent);
    // The button that was pressed is gone, so the keyboard goes on from the agent it made.
    requestAnimationFrame(() =>
      list.current
        ?.querySelector<HTMLElement>(`[data-agent="${agent.id}"] button`)
        ?.focus({ preventScroll: true }),
    );
  };
  const installed = catalog.filter((a) => a.connect === 'installed' && a.install);
  const here = installed.filter((a) => found[a.kind]?.found);
  // The maker's desktop app is here, and only the program is missing.
  const almost = installed.filter((a) => !found[a.kind]?.found && found[a.kind]?.desktopApp);
  const elsewhere = installed.filter((a) => !found[a.kind]?.found && !almost.includes(a));
  const of = (kind: string | undefined) => connected.filter((c) => c.kind === kind);
  // The first one that's ready is the obvious thing to do, so it gets the strong button.
  const first =
    connected.length > 0
      ? undefined
      : fresh && found[fresh]?.found
        ? fresh
        : (here.find((a) => found[a.kind]?.signedIn !== 'no') ?? here[0])?.kind;
  const own = catalog.find((a) => a.connect === 'api-key');
  const custom = catalog.find((a) => a.connect === 'installed' && !a.install);
  const pretend = catalog.find((a) => a.connect === 'practice');
  const open = more ?? (looked && here.length === 0 && almost.length === 0);
  // What was just installed is offered right away, also to the keyboard.
  const isHere = Boolean(fresh && found[fresh]?.found);
  useEffect(() => {
    if (!isHere) return;
    const line = list.current?.querySelector<HTMLElement>(`[data-kind="${fresh}"]`);
    [...(line?.querySelectorAll('button') ?? [])].at(-1)?.focus();
    line?.scrollIntoView({ block: 'nearest' });
  }, [isHere, fresh]);
  const rows = (kind: string | undefined) =>
    mode !== 'settings' && of(kind).map((agent) => <AgentRow key={agent.id} agent={agent} brief />);

  if (!looked) {
    return (
      <div className={css.looking}>
        <Working kind="read" label="Looking for coding agents on this computer" />
      </div>
    );
  }
  if (isPreview && here.length === 0 && almost.length === 0) {
    const names = installed.slice(0, FEW).map((a) => a.name);
    return (
      <div className={css.available}>
        <p className={css.lead}>
          This is a preview in your browser, so it can't reach agents on your computer or take an API key. The
          installed app connects {names.join(', ')} and {installed.length - names.length} more, and works with
          your own key. Here, the practice agent shows you around.
        </p>
        {practice && pretend && (
          <ul ref={list} className={css.list}>
            {of(pretend.kind).length === 0 && <Practice info={pretend} onConnected={made} />}
            {rows(pretend.kind)}
          </ul>
        )}
      </div>
    );
  }
  return (
    <div className={css.available}>
      {here.length === 0 && (
        <p className={css.lead}>{lead(almost.map((a) => found[a.kind]?.desktopApp?.name ?? a.name))}</p>
      )}
      <ul ref={list} className={css.list}>
        {here.map((info) =>
          of(info.kind).length > 0 ? (
            rows(info.kind)
          ) : (
            <Found
              key={info.kind}
              info={info}
              detected={found[info.kind] as Detected}
              strong={info.kind === first}
              onConnected={made}
            />
          ),
        )}
        {mode !== 'setup' &&
          here
            .filter((info) => info.accounts === 'many' && of(info.kind).length > 0)
            .map((info) => <SecondAccount key={`${info.kind} again`} info={info} />)}
        {almost.map((info) =>
          of(info.kind).length > 0 ? (
            rows(info.kind)
          ) : (
            <Missing
              key={info.kind}
              info={info}
              detected={found[info.kind]}
              strong={connected.length === 0 && here.length === 0 && info === almost[0]}
            />
          ),
        )}
        {elsewhere.map((info) => rows(info.kind))}
        {rows(own?.kind)}
        {rows(custom?.kind)}
        {own && (
          <WithKey
            info={own}
            strong={here.length === 0 && almost.length === 0 && connected.length === 0}
            again={of(own.kind).length > 0}
            onConnected={made}
          />
        )}
        {mode !== 'setup' && custom && <OwnCommand info={custom} onConnected={made} />}
        {practice && pretend && of(pretend.kind).length === 0 && (
          <Practice info={pretend} onConnected={made} />
        )}
        {practice && rows(pretend?.kind)}
      </ul>
      <div className={css.moreLine}>
        <Button
          look="quiet"
          icon={open ? CaretDown : CaretRight}
          aria-expanded={open}
          onClick={() => setMore(!open)}
        >
          {here.length + almost.length === 0 ? 'Get a coding agent' : 'Get another one'}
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
          {(all ? elsewhere : elsewhere.slice(0, FEW)).map((info) => (
            <Missing key={info.kind} info={info} />
          ))}
        </ul>
      )}
      {open && !all && elsewhere.length > FEW && (
        <Button look="quiet" className={css.rest} onClick={() => setAll(true)}>
          Show {elsewhere.length - FEW} more
        </Button>
      )}
      {(open || here.length === 0) && <WhereItLooked found={found} />}
    </div>
  );
}

function Found({
  info,
  detected,
  strong,
  onConnected,
}: {
  info: AgentKindInfo;
  detected: Detected;
  strong: boolean;
  onConnected: (agent: ConnectedAgent) => void;
}) {
  const [open, setOpen] = useState<'about' | 'key' | null>(null);
  const [busy, setBusy] = useState(false);
  const about = useId();

  const go = async () => {
    setBusy(true);
    try {
      const made = await connect({ kind: info.kind, name: info.name, auth: 'own-sign-in' });
      if (detected.signedIn === 'no') return openSignIn(made, true);
      onConnected(made);
      // It can't be asked whether it's signed in, so the only way to know is to say hello.
      if (detected.signedIn === 'unknown') void sayHello(made);
    } catch (error) {
      toastError(error);
      setBusy(false);
    }
  };
  const signedOut = detected.signedIn === 'no';
  return (
    <Line
      kind={info.kind}
      name={info.name}
      text={describe(detected)}
      trouble={signedOut || Boolean(detected.problem)}
      action={
        <>
          <IconButton
            icon={Info}
            label={`What ${info.name} needs and allows`}
            aria-expanded={open !== null}
            aria-controls={about}
            onClick={() => setOpen(open ? null : 'about')}
          />
          <Button
            look={strong ? 'primary' : 'plain'}
            disabled={busy}
            onClick={go}
            aria-label={`${signedOut ? 'Sign in to' : 'Connect'} ${info.name}`}
          >
            {signedOut ? 'Sign in' : 'Connect'}
          </Button>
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
                onConnected(made);
                void sayHello(made);
              }}
            />
          ) : (
            <>
              <About info={info} onKey={() => setOpen('key')} />
              {detected.program && (
                <p>
                  Started from <code className="selectable">{detected.program}</code>
                </p>
              )}
              <div className={css.formButtons}>
                <PickButton info={info} label="Use another copy" />
                {detected.from === 'picked' && (
                  <Button look="quiet" onClick={() => forgetPick(info.kind).catch(toastError)}>
                    Forget the one I picked
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </Line>
  );
}

/** For someone who has two. The same is in the menu of the agent itself, where few would look for it. */
function SecondAccount({ info }: { info: AgentKindInfo }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <Line
      name={`Another ${info.name} account`}
      text="With its own sign-in, to keep work and personal apart"
      action={
        <Button
          ref={toggle}
          aria-expanded={open}
          aria-label={`Add another ${info.name} account`}
          onClick={() => setOpen(!open)}
        >
          Add
        </Button>
      }
    >
      {open && (
        <OtherAccount
          info={info}
          onClose={() => {
            setOpen(false);
            toggle.current?.focus();
          }}
        />
      )}
    </Line>
  );
}

function WithKey({
  info,
  strong,
  again,
  onConnected,
}: {
  info: AgentKindInfo;
  strong: boolean;
  /** There is one already. */
  again: boolean;
  onConnected: (agent: ConnectedAgent) => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <Line
      name={info.name}
      text="Anthropic, OpenAI, Google, OpenRouter, or a model on this computer"
      action={
        <Button look={strong ? 'primary' : 'plain'} aria-expanded={open} onClick={() => setOpen(!open)}>
          {again ? 'Add another' : 'Add a key'}
        </Button>
      }
    >
      {open && (
        <KeyForm
          info={info}
          onCancel={() => {
            setOpen(false);
            toggle.current?.focus();
          }}
          onConnected={(agent) => {
            setOpen(false);
            onConnected(agent);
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
  onConnected: (agent: ConnectedAgent) => void;
}) {
  return (
    <Line
      name={info.name}
      text="Follows a script in the practice project. No account needed"
      action={
        <Button
          aria-label={`Connect ${info.name}`}
          onClick={() =>
            connect({ kind: info.kind, name: info.name, auth: 'none' }).then(onConnected, toastError)
          }
        >
          Connect
        </Button>
      }
    />
  );
}

function OwnCommand({
  info,
  onConnected,
}: {
  info: AgentKindInfo;
  onConnected: (agent: ConnectedAgent) => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [problem, setProblem] = useState('');
  return (
    <Line
      name={info.name}
      text="Any program that speaks the Agent Client Protocol"
      action={
        <Button
          ref={toggle}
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
              onConnected(agent);
            }, toastError);
          }}
        >
          <TextField
            autoFocus
            label="Name"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
          />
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
            <Button
              look="quiet"
              onClick={() => {
                setOpen(false);
                toggle.current?.focus();
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Line>
  );
}
