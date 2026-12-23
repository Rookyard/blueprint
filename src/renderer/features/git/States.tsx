/** The screen when there's nothing to show yet: what's missing, and the one step that helps. */
import { useState } from 'react';
import { type GitReady, type GitState, type SystemName, system } from '../../../shared';
import { useProject } from '../../state/project';
import { Button, Empty, Working } from '../../ui';
import { begin, copy, lookAgain, openPage, pullNow, pushNow, trust } from './actions';
import css from './Git.module.css';
import { showPage } from './store';
import { many } from './words';

/** Drawn with letters, like every empty screen: a line of commits, and one that leaves it. */
const LINE = String.raw`
 o---o---o---o
      \
       o---o
`.slice(1, -1);

const GET: Record<SystemName, { text: string; page?: string; command?: string }> = {
  windows: {
    text: 'Git for Windows is free. Install it with the choices it suggests, come back here and press Look again.',
    page: 'https://git-scm.com/downloads/win',
  },
  mac: {
    text: 'macOS brings its own. Run this in the terminal, press Install in the window that opens, and look again.',
    command: 'xcode-select --install',
  },
  linux: {
    text: 'It has the name "git" in every package manager. Install it, and look again.',
    page: 'https://git-scm.com/downloads/linux',
  },
};

/** A button that knows it's busy, so nobody presses it twice. */
function Step({ label, busy, run }: { label: string; busy: string; run: () => Promise<unknown> }) {
  const [now, setNow] = useState(false);
  return (
    <Button
      look="primary"
      disabled={now}
      onClick={() => {
        setNow(true);
        void run().finally(() => setNow(false));
      }}
    >
      {now ? <Working kind="read" label={busy} color="currentColor" /> : label}
    </Button>
  );
}

export function NotReady({ git }: { git: Exclude<GitState, GitReady> }) {
  const name = useProject((s) => s.current?.name) ?? 'This project';
  if (git.kind === 'reading' || git.kind === 'no-project') {
    return (
      <div className={css.waiting}>
        {git.kind === 'reading' && <Working kind="read" label="Reading the project's history" />}
      </div>
    );
  }
  if (git.kind === 'no-program') {
    const get = GET[system.system];
    return (
      <Empty
        title="Git isn't on this computer"
        text={
          <>
            {get.text}
            {get.command && <code className={`selectable ${css.command}`}>{get.command}</code>}
          </>
        }
      >
        {get.page && (
          <Button look="primary" onClick={() => void openPage(get.page!)}>
            Open the download page
          </Button>
        )}
        {get.command && (
          <Button look="primary" onClick={() => void copy(get.command!, 'it')}>
            Copy it
          </Button>
        )}
        <Button onClick={() => void lookAgain()}>Look again</Button>
      </Empty>
    );
  }
  if (git.kind === 'no-repository') {
    return (
      <Empty
        art={LINE}
        title={`${name} doesn't use git yet`}
        text="Git keeps versions of your project that you can name, send to a server and share with others. The timeline goes on by itself either way."
      >
        <Step label="Start using git here" busy="Starting" run={begin} />
      </Empty>
    );
  }
  if (git.kind !== 'held') return null;
  return (
    <Empty
      title="This project brought git settings of its own"
      text={
        <>
          They start programs or change where your work goes, so nothing has run yet. If you didn't put them
          there, find out what they do before you say yes.
          <code className={`selectable ${css.command}`}>{git.why.join('\n')}</code>
        </>
      }
    >
      <Step label="Use these settings" busy="Reading" run={trust} />
    </Empty>
  );
}

/** Nothing is open, nothing is chosen. */
export function AllCommitted({ git }: { git: GitReady }) {
  const { ahead, behind, head, upstream } = git;
  const send = upstream && ahead > 0 && behind === 0;
  if (!head) {
    return (
      <Empty
        art={LINE}
        title="Nothing to commit yet"
        text="As soon as there's a file here, it shows up on the left."
      />
    );
  }
  return (
    <Empty
      art={LINE}
      title="Everything is in a commit"
      text={
        behind > 0
          ? `The server has ${many(behind, 'commit')} you don't have yet.`
          : send
            ? `${many(ahead, 'commit')} ${ahead === 1 ? 'is' : 'are'} only on this computer so far.`
            : 'What you or an agent changes next shows up here.'
      }
    >
      {behind > 0 && (
        <Button look="primary" onClick={() => void pullNow()}>
          Get {behind === 1 ? 'it' : 'them'}
        </Button>
      )}
      {send && (
        <Button look="primary" onClick={() => void pushNow()}>
          Send {ahead === 1 ? 'it' : 'them'}
        </Button>
      )}
      <Button onClick={() => showPage('history')}>See the history</Button>
    </Empty>
  );
}
