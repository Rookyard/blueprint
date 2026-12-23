/** Git's words, made plain. What it prints is meant for people who already know it. */
import { AppError } from '../../shared';

/** A name and a password or token in an address are nobody's business. `git@host` stays: it's no secret. */
export const hideTokens = (text: string): string =>
  text
    // Up to the last @ before the path: a password may hold one itself.
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^/\s'"]*)@/gi, (_whole, scheme: string, who: string) =>
      /^(ssh|git)/i.test(scheme) && !who.includes(':') ? `${scheme}${who}@` : scheme,
    )
    .replace(/([?&][\w-]*(?:token|secret|password|key)=)[^&\s'"]+/gi, '$1[hidden]')
    .replace(
      /\b(gh[oprsu]_|github_pat_|glpat-|gldt-|ATBB|ATATT|x-token-auth:)[A-Za-z0-9_=-]{8,}/g,
      '[hidden]',
    );
/** A name that's safe to show in a command someone may copy. Git allows signs a shell would act on. */
export const typeable = (name: string): boolean => /^[\w./@+-]+$/.test(name) && !name.startsWith('-');

/** What git or a script said, without colors, its hints and its own prefixes. */
export function cleanWords(text: string, most = 1500): string {
  const lines = hideTokens(text)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: that's what colors are made of
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    .split('\n')
    // A line that was drawn over again and again: only its last state counts.
    .map((line) => line.replace(/\r+$/, '').split('\r').at(-1) ?? '')
    .filter((line) => !/^hint:/.test(line));
  const whole = lines.join('\n').trim();
  return whole.length > most ? `…${whole.slice(-most)}` : whole;
}

const some = (names: string[]) =>
  names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
/** The files git lists under a complaint, each on a line of its own with a tab in front. */
const listed = (text: string) => [...text.matchAll(/^\t(\S.*)$/gm)].map((match) => (match[1] ?? '').trim());

export interface Trying {
  /** A command that would ask for the sign-in when it's typed in a terminal. */
  command?: string;
  server?: string;
}

/** The one place that knows what git's complaints mean. */
export function explain(text: string, trying: Trying = {}): AppError {
  const words = cleanWords(text);
  const has = (pattern: RegExp) => pattern.test(text);
  const there = trying.server ? `the server (${trying.server})` : 'the server';
  const once = `Run ${trying.command ?? 'git fetch'} once in the terminal and sign in there. After that it works here too.`;

  if (has(/index\.lock|\.lock': File exists|Another git process seems to be running/)) {
    return new AppError(
      'locked',
      'Another git is busy in this project, or one stopped halfway and left its lock behind.',
      'Wait a moment and try again. If nothing else uses git here, remove the file index.lock from the .git folder.',
    );
  }
  if (
    has(/Please tell me who you are|empty ident name|unable to auto-detect email|no (name|email) was given/)
  ) {
    return new AppError('no-name', "Git doesn't know who you are yet.", 'Say your name and email first.');
  }
  if (has(/cannot lock ref 'refs\/remotes/)) {
    return new AppError(
      'locked',
      'Something else is getting commits from the server right now.',
      'Wait a moment and try again.',
    );
  }
  if (has(/submodule paths contain changes that can/)) {
    const inside = listed(text);
    return new AppError(
      'inside-first',
      `${inside.length > 0 ? some(inside) : 'A repository inside this one'} has commits that its own server doesn't have yet.`,
      'Push those first, in its own folder. Otherwise nobody else could open this version.',
    );
  }
  // Reaching a server.
  if (has(/Host key verification failed/)) {
    return new AppError(
      'new-server',
      `This computer hasn't talked to ${there} before, so it can't be sure it's the right one.`,
      once,
    );
  }
  if (has(/Permission denied \(|Too many authentication failures|sign_and_send_pubkey/)) {
    return new AppError(
      'sign-in',
      `${there[0]?.toUpperCase()}${there.slice(1)} doesn't know this computer's key.`,
      `${once} If your key has a password, add it with ssh-add.`,
    );
  }
  if (
    has(
      /could not read (Username|Password)|Authentication failed|terminal prompts disabled|Invalid username or (password|token)|HTTP Basic: Access denied|returned error: 401|Support for password authentication was removed|Logon failed|Cannot prompt because user interactivity/i,
    )
  ) {
    return new AppError('sign-in', `${there[0]?.toUpperCase()}${there.slice(1)} wants you to sign in.`, once);
  }
  if (
    has(
      /Repository not found|returned error: 404|does not appear to be a git repository|repository '.*' not found/i,
    )
  ) {
    return new AppError(
      'no-such-server',
      `There's no repository at that address, or you can't see it.`,
      'Check the address, and that you are signed in with the right account.',
    );
  }
  if (
    has(/returned error: 403|Write access to repository not granted|Permission to .* denied to|access rights/)
  ) {
    return new AppError(
      'not-allowed',
      `You're signed in, but not allowed to do that on ${there}.`,
      'Ask whoever owns it for access, or sign in with another account in the terminal.',
    );
  }
  if (
    has(
      /Could not resolve (host|proxy)|Could not connect|Connection (timed out|refused|reset|closed)|Network is unreachable|No route to host|Failed to connect|unable to access|early EOF|the remote end hung up|Operation timed out|Temporary failure in name resolution/i,
    )
  ) {
    return new AppError(
      'offline',
      `${there[0]?.toUpperCase()}${there.slice(1)} isn't answering.`,
      'Check your connection, then try again.',
    );
  }
  // Pushing.
  if (has(/\(stale info\)/)) {
    return new AppError(
      'changed-there',
      'Someone sent commits to the server since you last looked, so nothing was replaced.',
      'Fetch first, and look at what is new.',
    );
  }
  if (has(/\(non-fast-forward\)|\(fetch first\)|Updates were rejected/)) {
    return new AppError(
      'behind',
      "The server has commits you don't have yet.",
      'Pull first, then push again.',
    );
  }
  if (has(/\[remote rejected\]|pre-receive hook declined|protected branch/)) {
    const said = [...cleanWords(text, 4000).matchAll(/^remote:\s*(\S.*)$/gm)].map((match) => match[1]);
    const reason = /\[remote rejected\][^\n]*\(([^)\n]+)\)/.exec(text)?.[1];
    return new AppError(
      'refused-there',
      "The server didn't take it.",
      cleanWords(said.join('\n') || reason || '', 600) || undefined,
    );
  }
  // Files in the way.
  if (
    has(
      /would be overwritten by|Please commit your changes or stash|cannot (pull with )?rebase: You have|contains? unstaged changes|local changes to the following files/i,
    )
  ) {
    const files = listed(text);
    const new_ = has(/untracked working tree files would be|untracked file/i);
    return new AppError(
      'in-the-way',
      files.length > 0
        ? `${new_ ? 'New files that git does not follow yet are' : 'Your open changes are'} in the way: ${some(files)}.`
        : 'Your open changes are in the way.',
      'Commit them, or put them on the shelf first.',
    );
  }
  if (has(/already exists, no checkout|could not restore untracked files/)) {
    return new AppError(
      'in-the-way',
      'Some of the new files on the shelf are in the project already.',
      'Move or commit those first, then try again.',
    );
  }
  if (
    has(
      /You have not concluded|you need to resolve your current index|unmerged files|needs merge|is not possible because you have|unresolved conflict/i,
    )
  ) {
    return new AppError('clashes', 'Settle the files both sides changed first.');
  }
  // Names and places.
  if (has(/already (checked out|used by worktree) at/)) {
    return new AppError(
      'elsewhere',
      'That branch is open in another folder right now.',
      'Use it there, or make a new branch from it.',
    );
  }
  if (
    has(
      /a (branch|tag) named .* already exists|(branch|tag) '.*' already exists|cannot lock ref|remote .* already exists/,
    )
  ) {
    return new AppError('taken', 'That name is taken.', 'Pick another one.');
  }
  if (has(/unrelated histories/)) {
    return new AppError('unrelated', "These two have nothing in common, so git won't bring them together.");
  }
  if (has(/Not possible to fast-forward/)) {
    return new AppError(
      'behind',
      'Both sides have new commits, and your git settings only allow a simple update.',
      'Bring them together in the terminal, with git merge or git rebase.',
    );
  }
  if (
    has(
      /gpg failed to sign|failed to write commit object|Couldn't (load|find) (public|private) key|signing failed/i,
    )
  ) {
    return new AppError(
      'not-signed',
      "Your git signs commits, and signing didn't work.",
      cleanWords(words, 500),
    );
  }
  if (has(/dubious ownership/)) {
    return new AppError(
      'not-yours',
      'This folder belongs to another user of this computer, so git leaves it alone.',
      'If you trust it, run the git config command that git shows in the terminal.',
    );
  }
  if (has(/No space left on device|disk quota/i)) {
    return new AppError('disk-full', 'The drive is full.', 'Make some room, then try again.');
  }
  if (has(/Permission denied|unable to (create|unlink|write)|Access is denied/i)) {
    return new AppError(
      'locked-file',
      "Git couldn't change one of the files.",
      `${words ? `${firstLine(words)} ` : ''}Close programs that may be using it, then try again.`,
    );
  }
  if (has(/bad object|object file .* is empty|loose object|corrupt|bad (index|signature)|index file/i)) {
    return new AppError('damaged', 'Something in the .git folder is damaged.', firstLine(words));
  }
  const first = firstLine(words);
  return new AppError('git', first ? `Git said: ${first}` : "Git couldn't do that.", rest(words));
}
const tidy = (line: string) => line.replace(/^(fatal|error|warning):\s*/i, '');
function firstLine(words: string): string {
  const lines = words.split('\n').filter((line) => line.trim());
  const line = lines.find((l) => /^(fatal|error):/i.test(l)) ?? lines[0] ?? '';
  const clean = tidy(line).trim();
  return clean.length > 240 ? `${clean.slice(0, 239)}…` : clean;
}
const rest = (words: string): string | undefined => {
  const lines = words.split('\n').filter((line) => line.trim());
  return lines.length > 1 ? lines.map(tidy).join('\n').slice(0, 800) : undefined;
};

/** `Writing objects:  40% (4/10)` becomes `Sending 40%`. Null for lines that say nothing useful. */
export function progressWords(line: string): string | null {
  const found = /^(remote:\s*)?([A-Z][\w ]+?):\s+(\d+)%/.exec(line.trim());
  if (!found) return null;
  const percent = `${found[3]}%`;
  const step = found[2] ?? '';
  if (found[1]) return `The server is getting ready, ${percent}`;
  if (/^Writing/.test(step)) return `Sending ${percent}`;
  if (/^Receiving/.test(step)) return `Getting ${percent}`;
  if (/^(Resolving|Unpacking)/.test(step)) return `Unpacking ${percent}`;
  if (/^(Compressing|Counting|Enumerating|Delta)/.test(step)) return `Packing ${percent}`;
  if (/^(Updating|Checking out)/.test(step)) return `Changing files ${percent}`;
  return null;
}
