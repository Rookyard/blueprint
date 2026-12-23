/** What scripts for bash, zsh and sh look like to the common reader. */
import { type BoxRule, type OwnRule, type Reader, type Spec, UNKNOWN } from '../common';
import { type CodeNode, field, fields } from '../tree';
import { steps } from './steps';

const list = (text: string) => new Set(text.split(/\s+/));
/** Functions and variables can have the same name, so variables keep their sign. */
const sign = (name: string) => `$${name}`;

/** `local item="$1"` at the start of a function says what it's given. */
export function givenIn(body: CodeNode | undefined): CodeNode[] {
  const found: CodeNode[] = [];
  for (const line of body?.children ?? []) {
    if (line.type === 'comment') continue;
    const sets = (line.type === 'declaration_command' ? line.children : [line]).filter(
      (one) => one.type === 'variable_assignment',
    );
    const given = sets.filter((one) => {
      const value = field(one, 'value');
      return value !== undefined && isGiven(value);
    });
    if (sets.length > given.length || (sets.length === 0 && line.type !== 'declaration_command')) break;
    found.push(...given);
  }
  return found;
}
/** `$1`, `"${2:-main}"` and `("$@")`, and nothing else. */
const isGiven = (value: CodeNode): boolean => {
  if (/^(variable_name|special_variable_name)$/.test(value.type)) return true;
  if (value.type === 'expansion')
    return /^(special_)?variable_name$/.test(value.children[0]?.type ?? '') && value.end - value.start < 40;
  return (
    /^(string|simple_expansion|array)$/.test(value.type) &&
    value.children.length === 1 &&
    isGiven(value.children[0]!)
  );
};

const functionRule: BoxRule = {
  kind: 'function',
  params: (node) => {
    const body = field(node, 'body');
    const given = givenIn(body);
    const [first, last] = [given[0], given[given.length - 1]];
    return (
      first && last && { type: 'given', start: first.start, end: last.end, children: given, parent: body }
    );
  },
  signature: (node, read) => `${read.say(field(node, 'name'))}()`,
  // One that another function makes is there only after that one ran.
  isHidden: (_, read) => read.isInFunction,
};
/** `readonly MOST=20` */
const constant: OwnRule = Object.assign(
  (node: CodeNode, read: Reader) => {
    const isFixed = /^(readonly|declare\s+-\w*r|typeset\s+-\w*r)/.test(read.say(node));
    for (const set of node.children) {
      const name = field(set, 'name');
      const value = field(set, 'value');
      if (set.type !== 'variable_assignment' || !name || !isFixed || read.isInFunction) {
        read.walk(set);
        continue;
      }
      read.box(node, name, 'value', {
        kind: 'value',
        signature: (at, inner) => inner.flat(at),
        inside: () => read.walk(value),
      });
      const own = read.module.decls.findLast((one) => one.id && one.name === read.say(name));
      if (own) own.name = sign(own.name);
    }
  },
  {
    rule: {
      kind: 'value',
      name: (node: CodeNode) =>
        field(
          node.children.find((one) => field(one, 'name')),
          'name',
        ),
    } as BoxRule,
  },
);

/** The end of a path that's put together: `"$(dirname "$0")/lib.sh"` is `lib.sh`. */
function fileIn(node: CodeNode | undefined, read: Reader): string | undefined {
  const text = read.say(node).replace(/["']/g, '');
  const said = /^(?:\$\([^)]*\)|\$\{[^}]*\}|\$\w+|`[^`]*`)*(\/?[\w.@%+-]+(?:\/[\w.@%+-]+)*)$/.exec(text)?.[1];
  if (!said) return undefined;
  return text === said ? said.replace(/^\/(?!\/)/, '') : `./${said.replace(/^\//, '')}`;
}
/** These run what comes after them. */
const BEFORE = /^(sudo|exec|command|time|nohup|env|nice|run|builtin|eval)$/;
const SHELLS = /^((\/usr)?\/bin\/)?(ba|da|k|z)?sh$/;

function command(node: CodeNode, read: Reader) {
  const words = [field(node, 'name')?.children[0], ...fields(node, 'argument')].flatMap((one) => one ?? []);
  let at = 0;
  const say = (i: number) => (words[i]?.type === 'word' ? read.say(words[i]) : '');
  while (BEFORE.test(say(at)) && at < words.length - 1) {
    at++;
    while (/^-|=/.test(say(at)) && at < words.length - 1) at++;
  }
  const name = say(at);
  const said = words[at];
  const next = words[at + 1];
  const bring = (file: string | undefined, isPart: boolean) => {
    if (!file) return;
    const more = isPart ? { all: true, isPublic: true } : { isQuiet: true };
    read.module.imports.push({ file, ...more, scope: read.scope });
  };
  if (name === 'source' || name === '.') bring(fileIn(next, read), true);
  else if (SHELLS.test(name))
    bring(
      fileIn(
        words.find((one, i) => i > at && !read.say(one).startsWith('-')),
        read,
      ),
      false,
    );
  else if (/\.(ba|z|k)?sh["']?$/.test(read.say(said))) bring(fileIn(said, read), false);
  else if (said && /^[\p{L}_][\w:.@+-]*$/u.test(name))
    read.called({ k: 'name', path: [name] }, undefined, said);
  // `trap cleanup EXIT` runs `cleanup` later.
  if (name === 'trap' && next && /^\w+$/.test(read.say(next).replace(/^["']|["']$/g, '')))
    read.use({ k: 'name', path: [read.say(next).replace(/["']/g, '')] }, 'uses', next);
  read.walkAll(
    node.children.filter((child) => child.field !== 'name' || !/^[\w./-]+$/.test(read.say(child))),
  );
  return UNKNOWN;
}

export const spec: Spec = {
  id: 'shell',
  joiner: '.',
  isScript: true,
  scopes: [],
  skip: ['word', 'raw_string', 'number', 'string_content', 'special_variable_name', 'test_operator', 'regex'],
  // Every script is a program of its own. What it brings in with `source` belongs to it.
  spaceOf: (path) => [path.replaceAll('.', '/')],
  locate: ({ file = '' }, from, project) => project.files.find(file, from, ['.sh', '.bash', '.zsh']),
  packageOf: () => undefined,
  boxes: { function_definition: functionRule, declaration_command: constant },
  params: (at, read) =>
    at.children.map((set) => {
      const value = field(set, 'value');
      return {
        name: read.say(field(set, 'name')),
        ...(/:?-/.test(read.say(value)) ? { optional: true } : {}),
        many: /@|\*/.test(read.say(value)),
      };
    }),
  ex: {
    command,
    variable_name: (node, read) => {
      const name = sign(read.say(node));
      if (!read.localNamed(name)) read.named([name], node);
      return UNKNOWN;
    },
    variable_assignment: (node, read) => {
      read.walk(field(node, 'value'));
      if (read.isInFunction) read.name(sign(read.say(field(node, 'name'))), UNKNOWN);
      return UNKNOWN;
    },
  },
  common:
    list(`echo printf cd ls cp mv rm mkdir rmdir touch cat grep egrep sed awk cut sort uniq head tail tr wc
    find xargs tee test read exit return shift set unset export local declare typeset readonly eval exec source trap
    kill wait sleep date true false pwd pushd popd type which hash alias umask ulimit getopts let time
    git gh docker podman kubectl helm terraform aws gcloud az npm npx yarn pnpm bun node deno python python3 pip pip3
    ruby gem bundle php composer go cargo rustc make cmake ninja gcc clang java javac mvn gradle swift xcodebuild
    curl wget ssh scp rsync tar gzip gunzip zip unzip jq yq openssl systemctl service apt apt-get yum dnf brew pacman
    chmod chown ln basename dirname realpath readlink mktemp stat du df ps top id whoami uname hostname env sudo
    diff patch vim nano less more man open code start stop restart status main usage help install update build clean
    autoload compdef bindkey setopt zstyle zmodload is-at-least add-zsh-hook
    run log info warn error die fail setup init`),
  steps,
};
