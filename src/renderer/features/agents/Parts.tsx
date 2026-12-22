/** The pieces that more than one part of the board uses. */
import { Check } from '@phosphor-icons/react';
import { type AgentKindInfo, type ConnectedAgent, PRODUCT } from '../../../shared';
import { Button, cx, Working } from '../../ui';
import css from './Agents.module.css';
import { WebLink } from './Copy';
import { openSignIn, sayHello, useConnect } from './store';

/** For what opens under a line near the bottom of a small window. */
export const intoView = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' });

/** One line on the board with nothing plugged in: a name, what we know, and what to do. */
export function Line({
  name,
  text,
  trouble,
  action,
  kind,
  still,
  children,
}: {
  name: string;
  text: string;
  trouble?: boolean;
  action: React.ReactNode;
  /** So the keyboard can be brought here. */
  kind?: string;
  /** What's under it was there from the start, so the page stays where it is. */
  still?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <li className={css.line} data-kind={kind}>
      <span className={css.socket} aria-hidden="true" />
      <div className={css.what}>
        <strong>{name}</strong>
        <span className={cx(trouble && css.trouble)}>{text}</span>
      </div>
      <div className={css.act}>{action}</div>
      {children && (
        <div ref={still ? undefined : intoView} className={css.under}>
          {children}
        </div>
      )}
    </li>
  );
}
/** What stands where the Connect button was. */
export const Plugged = () => (
  <span className={css.plugged}>
    <Check size={14} weight="bold" aria-hidden="true" />
    Connected
  </span>
);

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

/** What came of the last hello, and the way to put it right. */
export function HelloLine({
  agent,
  onKey,
  again,
}: {
  agent: ConnectedAgent;
  onKey: () => void;
  /** Offer another try here, because there's no button for it beside the name. */
  again: boolean;
}) {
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
  const canChangeKey = hello.fix === 'key';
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
      {again && !hello.ok && !canSignIn && !canChangeKey && (
        <Button onClick={() => sayHello(agent)}>Try again</Button>
      )}
    </div>
  );
}
