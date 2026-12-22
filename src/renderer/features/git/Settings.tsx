/** Settings for git: who signs, looking on the server, and who wrote a line. */
import { useEffect, useState } from 'react';
import { useGit } from '../../state/git';
import { useSettings } from '../../state/settings';
import { Button, TextField, toast } from '../../ui';
import { Row, SwitchRow, save } from '../settings/public';
import { setMe } from './actions';
import css from './Git.module.css';

export function GitSettings() {
  const git = useGit((s) => s.git);
  const { fetch, blame } = useSettings((s) => s.git);
  return (
    <>
      <Row
        label="Name and email"
        help={
          git.kind === 'ready'
            ? 'Every commit is signed with them, and everyone who gets it can see both.'
            : 'Open a project that uses git to see and change who signs its commits.'
        }
        keywords="author user identity sign commits"
        wide={git.kind === 'ready'}
      >
        {git.kind === 'ready' && <Me me={git.me} />}
      </Row>
      <SwitchRow
        label="Look on the server now and then"
        help="Every few minutes while a project is open, so you see when there's something new. It only looks: your files stay as they are."
        keywords="fetch automatic remote origin"
        value={fetch}
        onChange={(next) => save({ git: { fetch: next } })}
      />
      <SwitchRow
        label="Say who wrote the line you're on"
        help="In small print at the end of the line, with the commit it came in."
        keywords="blame annotate author"
        value={blame}
        onChange={(next) => save({ git: { blame: next } })}
      />
    </>
  );
}
function Me({ me }: { me?: { name: string; email: string } }) {
  const [name, setName] = useState(me?.name ?? '');
  const [email, setEmail] = useState(me?.email ?? '');
  const [tried, setTried] = useState(false);
  useEffect(() => {
    setName(me?.name ?? '');
    setEmail(me?.email ?? '');
  }, [me?.name, me?.email]);
  const changed = name.trim() !== (me?.name ?? '') || email.trim() !== (me?.email ?? '');
  const badMail = !/^\S+@\S+$/.test(email.trim());
  const keep = async (here: boolean) => {
    setTried(true);
    if (!name.trim() || badMail) return;
    if (await setMe({ name: name.trim(), email: email.trim(), here }))
      toast('Your next commit is signed like this.');
  };
  return (
    <div className={css.me}>
      <TextField
        label="Name"
        value={name}
        problem={tried && !name.trim() ? 'A name, or what people call you.' : undefined}
        onChange={(e) => setName(e.target.value)}
      />
      <TextField
        label="Email"
        value={email}
        problem={tried && badMail ? 'An email address, like you@example.com.' : undefined}
        onChange={(e) => setEmail(e.target.value)}
      />
      {changed && (
        <div className={css.meButtons}>
          <Button look="primary" onClick={() => void keep(false)}>
            Use it everywhere
          </Button>
          <Button onClick={() => void keep(true)}>Only in this project</Button>
        </div>
      )}
    </div>
  );
}
