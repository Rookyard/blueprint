/** Agents that aren't on this computer yet, or not in a way that can be used: one press puts them there. */
import { ArrowClockwise, CaretDown, CaretRight, FolderOpen } from '@phosphor-icons/react';
import { useId, useState } from 'react';
import { type AgentKindInfo, AppError, type Detected, isMac, PRODUCT, system } from '../../../shared';
import { Button, toastError, Working } from '../../ui';
import css from './Agents.module.css';
import { CommandLine, WebLink } from './Copy';
import { Line } from './Parts';
import { SmallTerminal } from './SignIn';
import { type Install, install, lookAround, pick, stopInstall, useConnect } from './store';

/** Why the desktop app isn't enough by itself. What's known and what's a guess: docs/AGENTS.md. */
function whyNot(kind: string, name: string, app: NonNullable<Detected['desktopApp']>): string {
  if (kind === 'claude-code') {
    return app.why === 'locked'
      ? 'The Claude app has a copy of Claude Code that only starts from inside the app. Install one next to it, and sign in once more: the app keeps its own sign-in to itself.'
      : `${PRODUCT.name} runs Claude Code, which the Claude app only gets when you first open its Code tab. Install it here, or open that tab once and look again. Either way you sign in once more.`;
  }
  const shared = 'They share their settings, so you may be signed in already.';
  return app.why === 'locked'
    ? `The ${app.name} app keeps its ${name} where other apps can't start it. Install one next to it. ${shared}`
    : `The ${app.name} app on this computer came without ${name}. Install it next to it. ${shared}`;
}

/** Pointing at a program that's kept in a place of its own. */
export function PickButton({
  info,
  label,
  look,
}: {
  info: AgentKindInfo;
  label: string;
  look?: 'plain' | 'quiet';
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await pick(info.kind);
    } catch (error) {
      if (!(error instanceof AppError)) toastError(error);
      else setProblem([error.message, error.hint].filter(Boolean).join(' '));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button look={look} icon={FolderOpen} disabled={busy} onClick={go}>
        {label}
      </Button>
      {problem && (
        <p className={css.refused} role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

export function Missing({
  info,
  detected,
  strong = false,
}: {
  info: AgentKindInfo;
  detected?: Detected;
  /** The obvious next thing to do on this screen. */
  strong?: boolean;
}) {
  const running = useConnect((s) => s.installs[info.kind]);
  const app = detected?.desktopApp;
  const [open, setOpen] = useState(false);
  const id = useId();
  // With the app on this computer, this is what someone came for, so nothing has to be opened first.
  const shown = Boolean(app) || open || Boolean(running);
  return (
    <Line
      name={info.name}
      text={app ? `You have the ${app.name} app. One step is missing` : `By ${info.maker}`}
      still={Boolean(app)}
      action={
        !app && (
          <Button
            look="quiet"
            aria-expanded={shown}
            aria-controls={id}
            aria-label={`How to get ${info.name}`}
            disabled={Boolean(running)}
            onClick={() => setOpen(!open)}
          >
            How to get it
          </Button>
        )
      }
    >
      {shown && info.install && (
        <div id={id} className={css.about}>
          {!running && <p>{app ? whyNot(info.kind, info.name, app) : info.needs}</p>}
          {running ? (
            <Installing info={info} now={running} />
          ) : (
            <Offer info={info} command={info.install.command} strong={strong} brief={Boolean(app)} />
          )}
        </div>
      )}
    </Line>
  );
}

/** What would run comes before the button that runs it. */
function Offer({
  info,
  command,
  strong,
  brief,
}: {
  info: AgentKindInfo;
  command: string;
  strong: boolean;
  /** Two of these can be open from the start, and there's a "Look again" for both. */
  brief: boolean;
}) {
  const looking = useConnect((s) => s.looking);
  return (
    <>
      <CommandLine command={command} />
      <div className={css.formButtons}>
        <Button
          look={strong ? 'primary' : 'plain'}
          onClick={() => install(info)}
          aria-label={`Install ${info.name} here`}
        >
          Install it here
        </Button>
        {!brief && (
          <Button
            look="quiet"
            icon={ArrowClockwise}
            disabled={looking}
            onClick={() => lookAround().catch(toastError)}
          >
            It's installed, look again
          </Button>
        )}
        <PickButton info={info} label="It's somewhere else" look="quiet" />
      </div>
      <p className={css.quiet}>
        That's the command from {info.maker.includes('open source') ? 'its' : `${info.maker}'s`}{' '}
        {info.install && <WebLink to={info.install.docs}>own instructions</WebLink>}. You can also run it
        yourself in {system.terminal}.
      </p>
    </>
  );
}

/** The installer at work. It goes on when this is closed, and shows up again when it's opened. */
function Installing({ info, now }: { info: AgentKindInfo; now: Install }) {
  const failed = now.state === 'failed';
  return (
    <>
      {now.terminal ? (
        <SmallTerminal id={now.terminal} label={`Installing ${info.name}`} />
      ) : (
        !failed && <Working kind="run" label="Opening a terminal" />
      )}
      {failed && (
        <p className={css.problem} role="alert">
          {now.problem}
        </p>
      )}
      <div className={css.formButtons}>
        {failed ? (
          <>
            <Button onClick={() => install(info)}>Try again</Button>
            <Button look="quiet" onClick={() => stopInstall(info.kind)}>
              Close
            </Button>
            <PickButton info={info} label="It's somewhere else" look="quiet" />
          </>
        ) : (
          <>
            <Working
              kind="run"
              label={now.state === 'looking' ? `Looking for ${info.name}` : `Installing ${info.name}`}
            />
            <Button look="quiet" onClick={() => stopInstall(info.kind)}>
              Stop
            </Button>
          </>
        )}
      </div>
    </>
  );
}

/** Never just "nothing was found": the folders, for someone who knows where theirs is. */
export function WhereItLooked({ found }: { found: Record<string, Detected> }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const all = Object.values(found);
  const folders = [...new Set(all.flatMap((one) => one.looked ?? []))];
  const linux = all.find((one) => one.linux)?.linux;
  if (folders.length === 0) return null;
  return (
    <div className={css.where}>
      <Button
        look="quiet"
        icon={open ? CaretDown : CaretRight}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        Where it looked
      </Button>
      {open && (
        <div id={id} className={css.places}>
          <p>
            In these {folders.length} folders, for programs with the names these agents have. If yours is in
            another place, choose "It's somewhere else" under its name.
          </p>
          <ul className="selectable">
            {folders.map((folder) => (
              <li key={folder}>
                <code>{folder}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!isMac && linux && (
        <p className={css.quiet}>
          Linux is on this computer too ({new Intl.ListFormat('en').format(linux)}). {PRODUCT.name} can't look
          in there yet, so an agent that's only installed in Linux doesn't show up.
        </p>
      )}
    </div>
  );
}
