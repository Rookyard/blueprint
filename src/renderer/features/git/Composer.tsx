/** Where the next commit gets its words. */
import { CaretDown, PencilLine } from '@phosphor-icons/react';
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { GitReady } from '../../../shared';
import { useAgents } from '../../state/agents';
import { useGit } from '../../state/git';
import { useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { Button, Menu, type MenuItem, TextField, Working } from '../../ui';
import { commit, finish, setMe, startAgain, writeMessage } from './actions';
import css from './Composer.module.css';
import { useGitView } from './store';
import { GitWord, many } from './words';

/** Longer first lines are cut short in most places that show them. */
const LONG = 72;

export function Composer({ git }: { git: GitReady }) {
  const message = useGitView((s) => s.message);
  const again = useGitView((s) => s.again);
  const busy = useGit((s) => s.busy);
  const agents = useAgents((s) => s.connected);
  const [missing, setMissing] = useState(false);
  const [writing, setWriting] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const chosen = git.files.filter((f) => f.chosen).length;
  const all = git.files.filter((f) => f.chosen || f.open).length;
  const clashes = git.files.filter((f) => f.clash).length;

  // The box grows with what's written in it, up to a point.
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words, another height
  useEffect(() => {
    const element = body.current;
    if (!element) return;
    element.style.height = '0';
    element.style.height = `${Math.min(150, Math.max(48, element.scrollHeight + 2))}px`;
  }, [message.body]);

  if (git.middle) return <Middle git={git} clashes={clashes} />;
  if (!git.me) return <WhoAreYou />;

  const send = async (options: Parameters<typeof commit>[0] = {}) => {
    // The keys work while the button waits.
    if (nothing || busy) return;
    if ((await commit(options)) === 'title') {
      setMissing(true);
      title.current?.focus();
    }
  };
  const write = async (agentId?: string) => {
    setWriting(true);
    await writeMessage(agentId);
    setWriting(false);
    title.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    e.stopPropagation();
    void send({ push: e.shiftKey });
  };
  const nothing = all === 0 && !again;
  const what = again
    ? 'Replace the last commit'
    : chosen > 0
      ? `Commit ${many(chosen, 'file')}`
      : `Commit all ${many(all, 'file')}`;
  const more = (): MenuItem[] => [
    ...(nothing
      ? []
      : [
          {
            label: 'Commit and send to the server',
            keys: 'Ctrl+Shift+Enter',
            run: () => void send({ push: true }),
          },
          ...(chosen > 0 && all > chosen
            ? [{ label: `Commit all ${many(all, 'file')}`, run: () => void send({ all: true }) }]
            : []),
        ]),
    ...(git.head
      ? [
          ...(nothing ? [] : ['divider' as const]),
          { label: 'Replace the last commit', checked: again, run: () => void startAgain(!again) },
        ]
      : []),
  ];
  const writer = (
    <button
      type="button"
      className={css.write}
      disabled={writing || nothing}
      onClick={agents.length === 1 ? () => void write() : undefined}
    >
      {writing ? <Working kind="write" label="Writing" /> : <PencilLine size={14} aria-hidden="true" />}
      {!writing && 'Write it for me'}
    </button>
  );
  return (
    <form
      className={css.composer}
      aria-label="The next commit"
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className={css.paper} data-missing={missing && !message.title.trim()}>
        <input
          ref={title}
          className="voice"
          value={message.title}
          aria-label="What this commit does"
          aria-invalid={missing && !message.title.trim()}
          placeholder={missing ? 'Say in a few words what it does' : 'What does this commit do?'}
          onChange={(e) => {
            useGitView.setState({ message: { ...message, title: e.target.value } });
            setMissing(false);
          }}
        />
        {message.title.length > 50 && (
          <span
            className={css.length}
            data-long={message.title.length > LONG}
            title={message.title.length > LONG ? 'Most places cut it off after 72 letters' : undefined}
          >
            {message.title.length}
          </span>
        )}
        <textarea
          ref={body}
          className="voice"
          value={message.body}
          aria-label="More about it"
          placeholder="And why, if it isn't plain to see"
          onChange={(e) => useGitView.setState({ message: { ...message, body: e.target.value } })}
        />
      </div>
      <div className={css.under}>
        <span className={css.as} title={`${git.me.name} <${git.me.email}>`}>
          Signed {git.me.name}
        </span>
        {agents.length === 1 && writer}
        {agents.length > 1 && (
          <Menu items={agents.map((a) => ({ label: a.name, run: () => void write(a.id) }))} align="end">
            {writer}
          </Menu>
        )}
      </div>
      <div className={css.go}>
        <Button look="primary" type="submit" className={css.commit} disabled={nothing || busy !== null}>
          {nothing ? 'Nothing to commit' : what}{' '}
          {!nothing && git.branch && !again && <span className={css.to}>to {git.branch}</span>}
        </Button>
        {(!nothing || git.head) && (
          <Menu items={more} align="end">
            <Button look="primary" className={css.more} aria-label="Other ways to commit">
              <CaretDown size={12} weight="bold" aria-hidden="true" />
            </Button>
          </Menu>
        )}
      </div>
    </form>
  );
}

/** While something is halfway, the only commit to make is the one that finishes it. */
function Middle({ git, clashes }: { git: GitReady; clashes: number }) {
  return (
    <div className={css.composer}>
      <p className={css.words}>
        {clashes > 0
          ? `${many(clashes, 'file')} left to settle. Then this can be finished.`
          : 'Everything is settled. Look it over, and finish when it looks right.'}
      </p>
      <div className={css.go}>
        <Button look="quiet" onClick={() => void finish('give-up')}>
          Give up <GitWord>abort</GitWord>
        </Button>
        <Button
          look="primary"
          className={css.commit}
          disabled={clashes > 0}
          onClick={() => void finish('go-on')}
        >
          {git.middle?.of === 'merge' ? 'Finish the merge' : 'Go on'}
        </Button>
      </div>
    </div>
  );
}

/** Git signs every commit. The first time it has to be told with what. */
function WhoAreYou() {
  const called = useSettings((s) => s.name);
  const account = useProject((s) => s.app.suggestedName) ?? '';
  const mine = called || account;
  const [name, setName] = useState(mine);
  const [email, setEmail] = useState('');
  const [tried, setTried] = useState(false);
  const badMail = !/^\S+@\S+$/.test(email.trim());
  const keep = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (name.trim() && !badMail) void setMe({ name: name.trim(), email: email.trim(), here: false });
  };
  return (
    <form className={css.composer} onSubmit={keep} aria-label="Who signs your commits">
      <p className={css.words}>
        <b>Who signs your commits?</b> Everyone who gets them can see both. Git remembers it for all your
        projects.
      </p>
      <TextField
        label="Name"
        value={name}
        problem={tried && !name.trim() ? 'A name, or what people call you.' : undefined}
        onChange={(e) => setName(e.target.value)}
      />
      <TextField
        label="Email"
        value={email}
        placeholder="you@example.com"
        problem={tried && badMail ? 'An email address, like you@example.com.' : undefined}
        onChange={(e) => setEmail(e.target.value)}
      />
      <div className={css.go}>
        <Button look="primary" type="submit" className={css.commit}>
          Sign with this
        </Button>
      </div>
    </form>
  );
}
