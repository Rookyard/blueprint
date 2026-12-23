/** What scripts and modules of PowerShell look like to the common reader. */
import { type BoxRule, type Ex, lastName, type Reader, type Spec, type Ty, UNKNOWN } from '../common';
import { type CodeNode, field, fields } from '../tree';
import { steps } from './steps';

const list = (text: string) => new Set(text.split(/\s+/));
/** Capitals don't matter in a name, and `$script:Shelf` is the `$shelf` of the file. */
const variable = (node: CodeNode | undefined, read: Reader) =>
  read
    .say(node)
    .replace(/^[$@]\{?(?:(?:script|global|local|private|using):)?/i, '$')
    .replace(/\}$/, '')
    .toLowerCase();

/** `[Shop.Tin[]]` */
function type(node: CodeNode, read: Reader): Ty | undefined {
  const said = read
    .say(node)
    .replace(/^\[|\]$/g, '')
    .replace(/\s/g, '');
  const many = said.endsWith('[]');
  const inside = /^[\w.]*(?:List|Dictionary|Collection|HashSet|Queue|Stack)\[(?:[\w.]+,)?([\w.]+)\]$/.exec(
    said,
  )?.[1];
  const path = read.pathIn(inside ?? said.replace(/\[.*$/, ''));
  const is = path && read.known(path);
  return is && (many || inside) ? { path: ['[]'], args: [is] } : is;
}

/** `.SYNOPSIS` in the comment in front of a function, or the first one in it. */
function help(node: CodeNode, read: Reader): string | undefined {
  const around = node.parent?.children ?? [];
  const before = around[around.indexOf(node) - 1];
  const all = [...(field(node, 'body')?.children ?? []).slice(0, 2), ...(before ? [before] : [])];
  for (const one of all) {
    if (one.type !== 'comment') continue;
    const said =
      /^\s*\.(?:SYNOPSIS|DESCRIPTION)[ \t]*\r?\n([\s\S]*?)(?=^\s*\.[A-Z]+\b|#>|$(?![\s\S]))/im.exec(
        read.say(one),
      );
    if (said?.[1]?.trim()) return said[1].replace(/^\s*#[ \t]?/gm, '').trim();
  }
  return undefined;
}
/** What stands in front of its first bracket. The parameters are said apart. */
const signature = (node: CodeNode, read: Reader) =>
  `${read
    .say(node)
    .slice(0, (field(node, 'body')?.start ?? node.end) - node.start)
    .replace(/\s+/g, ' ')
    .replace(/\s*\{\s*$/, '')
    .trim()}`;
const callable: BoxRule = {
  kind: 'function',
  signature: (node, read) => {
    const params = field(node, 'parameters');
    const said = signature(node, read);
    if (!params || params.start < (field(node, 'body')?.start ?? 0)) return said;
    const names = params.children.flatMap((one) => read.say(field(one, 'name')) || []);
    return names.length > 0 ? `${said}(${names.join(', ')})` : said;
  },
  doc: help,
  // `[OutputType([Tin])]`
  ty: (node, read) => {
    const made = /\[OutputType\(\s*\[([\w.]+)\]/i.exec(
      read.say(node).slice(0, (field(node, 'parameters')?.start ?? node.start + 400) - node.start),
    )?.[1];
    const path = made && read.pathIn(made);
    return path ? read.known(path) : undefined;
  },
  // One that another function makes is there only while that one runs.
  isHidden: (_, read) => read.isInFunction,
};

/** The end of a path that's put together: `"$PSScriptRoot/lib/Tools.ps1"`, `(Join-Path $PSScriptRoot 'Tools.ps1')`. */
function fileIn(node: CodeNode | undefined, read: Reader): string | undefined {
  if (!node) return undefined;
  const text = read.say(node);
  const joined = /Join-Path\b(?:\s+-\w+)?\s+\$\w+\s+(?:-ChildPath\s+)?["']?([\w./\\-]+)["']?\s*\)?$/i.exec(
    text,
  )?.[1];
  const said = (joined ? `./${joined}` : text)
    .replace(/["']/g, '')
    .replace(/\\/g, '/')
    .replace(/^\$(PSScriptRoot|\w*(here|root|path|dir)\w*)\//i, './');
  return /^[\w./-]+$/.test(said) ? said : undefined;
}
const JUST =
  /^(where-object|where|\?|sort-object|sort|select-object|select|tee-object|tee|get-unique|write-output|echo)$/i;
const EACH = /^(foreach-object|foreach|%)$/i;
/** A block that a command in the middle of a pipe is given runs with each thing that comes along. */
function piece(node: CodeNode, read: Reader, of: Ex): Ex {
  if (node.type !== 'command') return read.ex(node);
  const name = read.say(field(node, 'name'));
  if (!JUST.test(name) && !EACH.test(name)) return read.ex(node);
  for (const arg of field(node, 'arguments')?.children ?? []) read.handed(arg, { k: 'each', of });
  return JUST.test(name) ? of : UNKNOWN;
}

function command(node: CodeNode, read: Reader): Ex {
  const name = field(node, 'name');
  const said = read.say(name);
  const args = field(node, 'arguments');
  const given = args?.children ?? [];
  const isRun = field(node, 'operator') !== undefined;
  const bring = (file: string | undefined, isPart: boolean) => {
    if (file)
      read.module.imports.push({ file, all: true, ...(isPart ? { isPublic: true } : {}), scope: read.scope });
  };
  if (isRun && name && !/^[\w-]+$/.test(said)) {
    // `. ./Tools.ps1` brings its functions along, `& ./build.ps1` only runs it.
    const file = fileIn(name, read);
    if (read.say(field(node, 'operator')) === '.') bring(file, true);
    else if (file) read.module.imports.push({ file, isQuiet: true, scope: read.scope });
    read.walk(name);
    read.walk(args);
    return UNKNOWN;
  }
  if (
    /^(import-module|ipmo)$/i.test(said) ||
    (/^using$/i.test(said) && /^module$/i.test(read.say(given[0])))
  ) {
    const names = given.filter((one) => one.type !== 'command_parameter' && !/^module$/i.test(read.say(one)));
    bring(fileIn(names[0], read), /\.psm1$/i.test(read.path));
  }
  if (/^\.{1,2}[\\/].*\.ps1$/i.test(said)) {
    const file = fileIn(name, read);
    if (file) read.module.imports.push({ file, isQuiet: true, scope: read.scope });
  }
  if (/^new-object$/i.test(said)) {
    const made = given.find((one) => one.type !== 'command_parameter');
    const path = read.pathIn(read.say(made));
    if (made && path)
      return read.made(
        { path },
        given.filter((one) => one !== made),
        made,
      );
  }
  // `Get-Command Add-Tea`, `Mock Add-Tea { }`
  if (/^(mock|get-command|should-invoke|assert-mockcalled)$/i.test(said)) {
    const meant = given.find((one) => one.type === 'generic_token');
    if (meant && /^\w+-\w+$/.test(read.say(meant))) read.named([read.say(meant)], meant);
  }
  if (name && /^[\p{L}_][\w-]*$/u.test(said)) {
    // `$teas | Add-Tea -Quiet`: what's handed over by name or through a pipe can't be counted.
    return read.called({ k: 'name', path: [said] }, args, name);
  }
  read.walk(args);
  return UNKNOWN;
}

export const spec: Spec = {
  id: 'powershell',
  joiner: '.',
  isScript: true,
  scopes: [],
  hasOnlyMembers: true,
  skip: ['number', 'command_parameter', 'attribute_list', 'type_literal', 'generic_token', 'param_block'],
  // What's in a file is its own until another one brings it in.
  spaceOf: (path) => [path.replaceAll('.', '/')],
  locate: ({ file = '' }, from, project) => {
    const last = file.split('/').pop() ?? '';
    const found = project.files.find(file, from, ['.psm1', '.ps1', `/${last}.psm1`]);
    // `Import-Module ./Shop.psd1`: the module has the name of what describes it.
    return found.length > 0 || !/\.psd1$/i.test(file)
      ? found
      : project.files.find(file.replace(/\.psd1$/i, '.psm1'), from);
  },
  packageOf: ({ file = '' }) =>
    /^[A-Za-z][\w.]*$/.test(file) && !/\.ps[md]?1$/i.test(file) ? file : undefined,
  type,
  boxes: {
    function_definition: callable,
    method_definition: {
      ...callable,
      ty: (node, read) => {
        const said = field(node, 'return_type');
        return said && type(said, read);
      },
      isHidden: (node, read) => /^\s*hidden\b/i.test(signature(node, read)),
    },
    class_definition: {
      kind: 'class',
      bases: (node) => fields(node, 'base'),
      fields: (node, read) =>
        (field(node, 'body')?.children ?? []).flatMap((one) => {
          const name = field(one, 'name');
          const at = field(one, 'type');
          return one.type === 'property' && name
            ? [{ name, as: variable(name, read), ty: at && type(at, read) }]
            : [];
        }),
      signature,
    },
    enum_definition: { kind: 'type', signature },
  },
  params: (at, read) =>
    at.children.flatMap((one) => {
      const name = field(one, 'name');
      if (one.type !== 'parameter' || !name) return [];
      const said = field(one, 'type');
      const isAsked = /Mandatory(?!\s*=\s*\$false)/i.test(read.say(one));
      return [
        {
          name: read.say(name).replace(/^\$/, ''),
          type: read.flat(said).replace(/^\[|\]$/g, '') || undefined,
          ty: said && type(said, read),
          at: name,
          // Whatever isn't asked for can be left out, and a pipe can bring any of them.
          ...(isAsked && !field(one, 'value') ? {} : { optional: true }),
          many: true,
        },
      ];
    }),
  ex: {
    command,
    pipe: (node, read) => {
      let is: Ex = UNKNOWN;
      for (const [i, one] of node.children.entries()) is = i === 0 ? read.ex(one) : piece(one, read, is);
      return is;
    },
    closure: (node, read) => {
      const params = field(node, 'parameters');
      const names = (params?.children ?? []).map((one) => ({
        name: variable(field(one, 'name'), read),
        ty: read.type(field(one, 'type')),
      }));
      return read.closure(names.length > 0 ? names : [{ name: '$_' }], field(node, 'body'));
    },
    variable: (node, read) => {
      const name = variable(node, read);
      if (name === '$this') return read.scope.on ? { k: 'typed', type: read.scope.on } : UNKNOWN;
      if (/^\$\w+:/.test(name)) return UNKNOWN;
      return read.localNamed(name === '$psitem' ? '$_' : name) ?? UNKNOWN;
    },
    assignment_expression: (node, read) => {
      const left = field(node, 'left');
      const is = read.ex(field(node, 'right'));
      // `[Tin]$tin = ...`
      const said = left?.type === 'cast_expression' ? field(left, 'type') : undefined;
      const to = said ? field(left, 'value') : left;
      if (to?.type !== 'variable') {
        read.walk(left);
        return UNKNOWN;
      }
      const ty = said && type(said, read);
      if (read.say(field(node, 'operator')) === '=')
        read.name(variable(to, read), ty ? { k: 'typed', type: ty } : is);
      return UNKNOWN;
    },
    foreach_statement: (node, read) => {
      const is = read.ex(field(node, 'right'));
      const name = field(node, 'left');
      if (name) read.name(variable(name, read), { k: 'each', of: is });
      read.walk(field(node, 'body'));
      return UNKNOWN;
    },
    member_expression: (node, read) => {
      const [of, name] = [field(node, 'object'), field(node, 'property')];
      if (of?.type === 'type_literal') {
        const path = type(of, read)?.path;
        return path && name ? read.memberIn({ k: 'name', path }, name) : UNKNOWN;
      }
      const from = read.ex(of);
      if (!name) return UNKNOWN;
      // What a class keeps is written with its sign: `[string]$Name`.
      const own: Ex = { k: 'member', of: from, name: `$${read.say(name).toLowerCase()}` };
      return node.parent?.type === 'call_expression' && node.field === 'function'
        ? read.memberIn(from, name)
        : own;
    },
    call_expression: (node, read) => {
      const fn = field(node, 'function');
      const args = field(node, 'arguments');
      const [of, name] = [field(fn, 'object'), field(fn, 'property')];
      // `[Tin]::new('Sencha')`
      if (of?.type === 'type_literal' && /^new$/i.test(read.say(name)))
        return read.made(type(of, read), args ? [args] : [], of);
      return read.call(fn, args, name ?? (fn && lastName(fn)));
    },
    cast_expression: (node, read) => {
      const [said, value] = [field(node, 'type'), field(node, 'value')];
      read.walk(value);
      const ty = said && type(said, read);
      return ty ? { k: 'typed', type: ty } : UNKNOWN;
    },
    parenthesized_expression: (node, read) => {
      const [first, ...rest] = node.children;
      const is = read.ex(first);
      read.walkAll(rest);
      return is;
    },
    hash_entry: (node, read) => {
      read.walkAll(node.children.slice(1));
      return UNKNOWN;
    },
  },
  same: list('Clone Where ToArray'),
  common:
    list(`cd ls cp mv rm cat echo pwd dir del copy move type cls clear exit sleep kill ps sort select where foreach
    git npm node python pip dotnet docker kubectl az aws gh curl wget tar ssh code notepad cmd powershell pwsh
    describe it context beforeall beforeeach afterall aftereach should mock inmodulescope task param prompt
    main help build test clean install start stop run log init setup`),
  steps,
};
