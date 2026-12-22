/**
 * Tells whether a command only looks at files of the project, so running it needs no question. Codex
 * asks about every command, also `cat`. This knows few commands and even fewer ways to write them, in
 * the words that bash, zsh and PowerShell read the same way. Anything else is asked about.
 */
export function onlyLooks(command: string, isInside: (path: string) => boolean): boolean {
  const steps = split(command);
  return steps !== null && steps.length > 0 && steps.every((words) => looks(words, isInside));
}

export type Look = { type: 'read'; path: string } | { type: 'search'; query: string } | { type: 'listFiles' };
/** What such a command looks at, for showing it. Null when that isn't certain. */
export function whatItLooksAt(command: string): Look[] | null {
  const steps = split(command);
  const found: Look[] = [];
  for (const [i, [name = '', ...rest]] of (steps ?? []).entries()) {
    const at = rest.findIndex((word) => /^-(literal)?path$/i.test(word));
    // Numbers and what comes after `-Encoding` aren't names of files.
    const named = rest.filter(
      (w, n) => !/^(-|\d+$)/.test(w) && !/^-(encoding|e|g|glob)$/i.test(rest[n - 1] ?? ''),
    );
    const [first, ...more] = at >= 0 ? [rest[at + 1] ?? ''] : named;
    if (/^(cat|head|tail|nl|get-content)$/i.test(name) && first !== undefined)
      found.push(...[first, ...more].map((path): Look => ({ type: 'read', path })));
    else if (name === 'sed' && more.length > 0)
      found.push(...more.map((path): Look => ({ type: 'read', path })));
    else if (/^(rg|grep)$/.test(name) && first !== undefined) found.push({ type: 'search', query: first });
    else if (/^(ls|find|get-childitem)$/i.test(name)) found.push({ type: 'listFiles' });
    // After a pipe these only cut the answer short.
    else if (i === 0 || !/^(head|tail|wc|cut|sed|select-object|measure-object)$/i.test(name)) return null;
  }
  return found.length > 0 ? found : null;
}

/** What each command may not be told: options that write, run something else, or lead out of the project. */
const LOOKS: Record<string, RegExp | null> = {
  cat: null,
  cut: null,
  head: null,
  ls: null,
  nl: null,
  pwd: null,
  stat: null,
  tail: null,
  wc: /^--files0/,
  grep: /^(-[a-z]*[fR]|--(file|deref))/,
  rg: /^(-[a-z]*[fzL]|--(file|follow|pre|hostname-bin|search-zip|ignore-file))/i,
  find: /^-(exec|ok|delete|fprint|fls|files0|follow|[HL])/,
  // PowerShell's own names. It looks for stars in paths between quotes too, and a link may be among them.
  'get-childitem': /^-fol/i,
  'get-content': /[*?[]/,
  'get-item': null,
  'get-location': null,
  'measure-object': null,
  'select-object': null,
  'select-string': /[*?[]/,
  'test-path': null,
};
/** `sed -n 1,80p`, and nothing else that sed can do. */
const PRINTS = /^\d+(,(\d+|\$))?p$/;

function looks([name = '', ...rest]: string[], isInside: (path: string) => boolean): boolean {
  const command = name.toLowerCase();
  if (command === 'sed') {
    const [quiet, script = '', ...files] = rest;
    if (quiet !== '-n' || !PRINTS.test(script)) return false;
    return files.every((file) => !file.startsWith('-') && staysInside(file, isInside));
  }
  if (command === 'ls' && rest.some((word) => /^-\w*L|^--deref/.test(word))) return false;
  if (!Object.hasOwn(LOOKS, command)) return false;
  const never = LOOKS[command];
  return rest.every((word) => !never?.test(word) && staysInside(word, isInside));
}
/** Every word could be a path, also the part after `--glob=`. */
function staysInside(word: string, isInside: (path: string) => boolean): boolean {
  const parts = word.startsWith('-') ? [word.slice(word.indexOf('=') + 1)] : [word];
  return parts.every((part) => {
    // The other folder up, home, a network drive, and PowerShell's `Env:`.
    if (/^~|^[\\/]{2}|^[a-z]\w+:(?! )/i.test(part) || part.split(/[\\/]/).includes('..')) return false;
    return part.startsWith('-') || isInside(part);
  });
}

/** The words of each step of a command, or null when something in it could mean more than it says. */
function split(command: string): string[][] | null {
  // Printable letters of a plain keyboard only: PowerShell takes curly quotes for quotes.
  if (command.length > 2000 || !/^[ -~]+$/.test(command)) return null;
  const steps: string[][] = [[]];
  let word: string | null = null;
  const next = () => {
    if (word !== null) steps.at(-1)?.push(word);
    word = null;
  };
  for (let i = 0; i < command.length; i++) {
    const letter = command.charAt(i);
    if (letter === ' ') next();
    else if (letter === "'" || letter === '"') {
      const end = command.indexOf(letter, i + 1);
      const inner = command.slice(i + 1, end);
      if (end < 0 || (letter === '"' && /[$`\\!]/.test(inner))) return null;
      word = (word ?? '') + inner;
      i = end;
    } else if (letter === '|' || (letter === '&' && command.charAt(i + 1) === '&')) {
      if (command.charAt(i + 1) === letter) i++;
      next();
      if (steps.at(-1)?.length === 0) return null;
      steps.push([]);
      // Outside quotes a star or question mark becomes file names, and a link may be among them.
    } else if (/[\w./\\:,=@%+-]/.test(letter)) word = (word ?? '') + letter;
    else return null;
  }
  next();
  return steps.at(-1)?.length === 0 ? null : steps;
}
