/**
 * The program's own sign-in, in a small terminal inside the dialog, so it works before a project is
 * open. Nothing typed or shown here is read by the app: it goes to the program and to its maker.
 */
import type { Terminal } from '@xterm/xterm';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { create } from 'zustand';
import { type ConnectedAgent, isMac, PRODUCT } from '../../../shared';
import { api } from '../../api';
import { useAgents } from '../../state/agents';
import { Button, Dialog, toastError, Working } from '../../ui';
import css from './Agents.module.css';
import { closeSignIn, forgetHello, lookFor, sayHello, useConnect } from './store';

/** Settings and the dialog can both be open. Only the one that opened last shows the sign-in. */
const useHosts = create<{ hosts: string[] }>(() => ({ hosts: [] }));

export function SignInDialog({ onSignedIn }: { onSignedIn?: (agent: ConnectedAgent) => void }) {
  const id = useId();
  useEffect(() => {
    useHosts.setState((s) => ({ hosts: [...s.hosts, id] }));
    return () => useHosts.setState((s) => ({ hosts: s.hosts.filter((h) => h !== id) }));
  }, [id]);
  const mine = useHosts((s) => s.hosts.at(-1) === id);
  const signingIn = useConnect((s) => s.signingIn);
  // A new terminal for every sign-in, never the one before.
  return mine && signingIn && <SignIn key={signingIn.agent.id} {...signingIn} onSignedIn={onSignedIn} />;
}

function SignIn({
  agent,
  isNew,
  onSignedIn,
}: {
  agent: ConnectedAgent;
  isNew: boolean;
  onSignedIn?: (agent: ConnectedAgent) => void;
}) {
  const info = useAgents((s) => s.catalog.find((c) => c.kind === agent.kind));
  const [terminal, setTerminal] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const over = useRef(false);

  useEffect(() => {
    let gone = false;
    let id: string | null = null;
    api.agents.signIn(agent.id).then(
      (opened) => {
        id = opened.terminalId;
        if (gone) void api.terminal.close(id).catch(() => {});
        else setTerminal(id);
      },
      (error) => {
        if (!gone) setProblem([error?.message, error?.hint].filter(Boolean).join(' '));
      },
    );
    return () => {
      gone = true;
      if (id) void api.terminal.close(id).catch(() => {});
    };
  }, [agent.id]);

  const done = useCallback(() => {
    if (over.current) return;
    over.current = true;
    forgetHello(agent.id);
    closeSignIn();
    onSignedIn?.(agent);
    void sayHello(agent);
  }, [agent, onSignedIn]);

  // Some programs can be asked. Only about the computer's usual account, not about a separate one.
  const askable = !agent.profileFolder;
  useEffect(() => {
    if (!terminal || !askable) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      const now = await lookFor(agent.kind).catch(() => undefined);
      if (gone) return;
      if (now?.signedIn === 'yes') done();
      else if (now?.signedIn === 'no') timer = setTimeout(ask, 2500);
    };
    timer = setTimeout(ask, 3000);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [terminal, askable, agent.kind, done]);

  const leave = async () => {
    if (over.current) return;
    over.current = true;
    closeSignIn();
    // It was only connected for this, so an unfinished sign-in leaves nothing behind.
    if (isNew) await api.agents.disconnect(agent.id).catch(toastError);
  };
  const finish = async () => {
    setChecking(true);
    const now = askable ? await lookFor(agent.kind).catch(() => undefined) : undefined;
    setChecking(false);
    if (now?.signedIn === 'no') setProblem(`${info?.name ?? agent.name} says it isn't signed in yet.`);
    else done();
  };
  const maker = info?.maker ?? 'its maker';
  return (
    <Dialog
      open
      onClose={leave}
      className={css.signIn}
      title={`Sign in to ${agent.name}`}
      art="agent"
      text={`This is ${info?.name ?? agent.name}'s own sign-in, with ${maker}. It usually opens your browser. ${PRODUCT.name} never sees your password.`}
      actions={
        <>
          {checking && <Working label="Asking whether you're signed in" />}
          <Button look="quiet" onClick={leave}>
            Not now
          </Button>
          <Button look="primary" onClick={finish} disabled={checking || !terminal}>
            I'm signed in
          </Button>
        </>
      }
    >
      {problem && (
        <p className={css.problem} role="alert">
          {problem}
        </p>
      )}
      {terminal ? (
        <SmallTerminal id={terminal} label={`${agent.name} sign-in`} />
      ) : (
        !problem && (
          <div className={css.screen}>
            <Working kind="run" label={`Starting ${info?.name ?? agent.name}`} />
          </div>
        )
      )}
    </Dialog>
  );
}

/** The page to sign in on, for when the program couldn't open the browser itself. */
const follow = (_event: MouseEvent, address: string) => {
  api.app.openExternal(address).catch(toastError);
};

export function SmallTerminal({ id, label }: { id: string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const place = box.current;
    if (!place) return;
    let gone = false;
    let screen: Terminal | undefined;
    let early: string[] | null = [];
    const undo: Array<() => void> = [
      api.on('terminal:data', (event) => {
        if (event.id !== id) return;
        if (early) early.push(event.data);
        else screen?.write(event.data);
      }),
    ];
    void (async () => {
      const [{ Terminal }, { FitAddon }, { WebLinksAddon }] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
        import('@xterm/addon-web-links'),
        import('@xterm/xterm/css/xterm.css'),
      ]);
      const history = await api.terminal.history(id).catch(() => '');
      if (gone) return;
      const color = (name: string) => getComputedStyle(place).getPropertyValue(name).trim();
      const made = new Terminal({
        fontFamily: '"Cascadia Mono", Consolas, "DejaVu Sans Mono", monospace',
        fontSize: 12,
        cursorBlink: false,
        allowProposedApi: false,
        // Programs pick their own colors, and most think every terminal is black.
        minimumContrastRatio: 4.5,
        linkHandler: { activate: follow },
        theme: {
          background: color('--panel-2'),
          foreground: color('--ink'),
          cursor: color('--accent'),
          selectionBackground: color('--code-selection'),
        },
      });
      screen = made;
      const fit = new FitAddon();
      made.loadAddon(fit);
      made.loadAddon(new WebLinksAddon(follow));
      made.open(place);
      made.attachCustomKeyEventHandler((event) => {
        const { key, shiftKey } = event;
        // On a Mac, copying and pasting are Command's, and Control+C still interrupts.
        const ctrl =
          (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) && !event.altKey;
        // Tab leaves the terminal, or the keyboard would be stuck in here.
        if (key === 'Tab') return false;
        // Left to the window, which turns these into pasting. Sign-ins often want a code.
        if ((ctrl && key.toLowerCase() === 'v') || (shiftKey && key === 'Insert')) return false;
        if (ctrl && key.toLowerCase() === 'c' && made.hasSelection()) {
          if (event.type === 'keydown') {
            navigator.clipboard.writeText(made.getSelection()).then(() => made.clearSelection(), toastError);
          }
          return false;
        }
        return true;
      });
      made.onData((text) => void api.terminal.write(id, text).catch(() => {}));
      made.onResize(({ cols, rows }) => void api.terminal.resize(id, cols, rows).catch(() => {}));
      fit.fit();
      made.write(history || (early ?? []).join(''));
      early = null;
      made.focus();
      const watch = new ResizeObserver(() => fit.fit());
      watch.observe(place);
      undo.push(
        () => watch.disconnect(),
        () => made.dispose(),
      );
    })();
    return () => {
      gone = true;
      for (const stop of undo) stop();
    };
  }, [id]);
  return <div ref={box} className={css.screen} role="application" aria-label={label} />;
}
