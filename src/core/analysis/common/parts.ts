/** Takes a box or a file apart, for every language that's described in a `Spec`. */
import type { Part, PartKind, Range, SymbolId } from '../../../shared';
import { buildParts } from '../parts/build';
import { type Around, connections, drafted, members } from '../parts/members';
import { capital, listed, question, verbPhrase, words } from '../parts/words';
import { isBefore } from '../text';
import { type CodeNode, type CodeTree, field } from '../tree';
import { Reader } from './read';
import type { BoxRule, Spec } from './spec';
import { CommonSteps } from './steps';

type Held = { kind: PartKind; label: string; range: Range };

export const commonParts =
  (spec: Spec) =>
  (id: SymbolId, tree: CodeTree, around: Around): Part[] => {
    const steps = new CommonSteps(tree, spec.steps);
    const usesIn = connections(around, id);
    const isFile = !id.includes('#');
    const own = around.symbols.filter((s) => (isFile ? !s.parentId : s.parentId === id));
    // Only for asking the rules where things are. Nothing is read with it.
    const read = new Reader(spec, id.split('#')[0] ?? '', tree);
    if (isFile)
      return members(
        id,
        own,
        drafted(steps.steps({ ...tree.root, children: loose(tree.root, spec) })),
        usesIn,
      );

    const box = around.symbols.find((s) => s.id === id);
    const at = box && boxAt(tree.root, tree.lines.offset(box.nameRange.start), read);
    if (!box || !at) return [];
    const { node, rule } = at;
    steps.selfName = around.symbols.find((s) => s.id === box.parentId)?.name ?? '';
    const body = rule.body ? rule.body(node, read) : field(node, 'body');
    const isShown = box.kind === 'component' && rule.isShown !== undefined;
    if (box.kind === 'class' || box.kind === 'type' || isShown) {
      const fields = (rule.fields?.(node, read) ?? []).filter((one) => !one.as);
      const taken = new Set(own.map((s) => `${s.range.start.line}:${s.range.start.column}`));
      const held = fields.flatMap(({ name }): Held[] => {
        const whole = nodeAround(name, body ?? node);
        const range = steps.range(whole);
        if (taken.has(`${range.start.line}:${range.start.column}`)) return [];
        return [{ kind: 'state', label: `Remember ${kept(read.say(name))}`, range }];
      });
      const parts = members(
        id,
        own,
        [...together(held, tree), ...promised(body, spec, read, steps), ...choices(body, tree, steps)],
        usesIn,
      );
      const shown = isShown ? rule.shows?.(node, read) : undefined;
      if (!shown) return parts;
      const said = {
        kind: 'component' as const,
        name: box.name,
        params: null,
        body: steps.body(shown, true),
      };
      const all = [
        ...parts.map((part) => ({ ...part, id: part.id.replace('/part', '/member') })),
        ...buildParts(id, said, usesIn),
      ];
      return all.sort((a, b) => (isBefore(a.range.start, b.range.start) ? -1 : 1));
    }
    if (box.kind === 'value') return members(id, own, [], usesIn);
    const list = rule.params ? rule.params(node, read) : field(node, 'parameters');
    const names = box.params.map((param) => param.name.replace(/^[$&*]+/, ''));
    return buildParts(
      id,
      {
        kind: box.kind === 'component' ? 'component' : 'function',
        name: box.name.split(spec.joiner).pop() ?? box.name,
        params: names.length > 0 && list ? { names, range: steps.range(list) } : null,
        body: steps.body(body, true),
      },
      usesIn,
    );
  };

/** Code at the top of a file that is no box and no import. */
function loose(root: CodeNode, spec: Spec): CodeNode[] {
  return root.children.filter(
    (node) =>
      !spec.boxes[node.type] &&
      !spec.imports?.[node.type] &&
      !spec.before?.includes(node.type) &&
      !/^(preproc|package|namespace|module)/.test(node.type),
  );
}
/** The node a box was made from, by where its name is. */
function boxAt(
  root: CodeNode,
  nameStart: number,
  read: Reader,
): { node: CodeNode; rule: BoxRule } | undefined {
  let node: CodeNode | undefined = root;
  let found: { node: CodeNode; rule: BoxRule } | undefined;
  while (node) {
    const written: Spec['boxes'][string] | undefined = read.spec.boxes[node.type];
    const rule: BoxRule | undefined = typeof written === 'function' ? written.rule : written;
    if (rule) {
      const name: CodeNode | undefined = rule.name ? rule.name(node, read) : field(node, 'name');
      if (name?.start === nameStart) found = { node, rule };
    }
    node = node.children.find((child) => child.start <= nameStart && nameStart < child.end);
  }
  return found;
}
/** `isPaid` is about whether something is paid. */
function kept(name: string): string {
  const found = /^[_$@]*(is|has|can)(?=[A-Z_])_?(.+)$/i.exec(name);
  return found ? `whether it ${found[1]?.toLowerCase()} ${words(found[2] ?? '')}` : words(name);
}
function nodeAround(node: CodeNode, body: CodeNode): CodeNode {
  let at = node;
  while (
    at.parent &&
    at.parent !== body &&
    !/^(\w+_)?parameter(s|_list)$/.test(at.parent.type) &&
    at.parent.start >= body.start &&
    at.parent.end <= body.end
  )
    at = at.parent;
  return at;
}
/** Twenty fields in a row are one thing to know, not twenty. */
function together(held: Held[], tree: CodeTree): Held[] {
  const groups: Held[][] = [];
  for (const one of held) {
    const last = groups[groups.length - 1];
    const before = last?.[last.length - 1];
    const between = before
      ? tree.text.slice(tree.lines.offset(before.range.end), tree.lines.offset(one.range.start))
      : '';
    if (last && before && !/\n[ \t]*\r?\n/.test(between) && last.length < 3) {
      if (
        before.range.start.line !== one.range.start.line ||
        before.range.start.column !== one.range.start.column
      )
        last.push(one);
    } else groups.push([one]);
  }
  return groups.map((group) => ({
    kind: 'state',
    label: `Remember ${listed(group.map((one) => one.label.replace(/^Remember /, '')))}`,
    range: { start: group[0]!.range.start, end: group[group.length - 1]!.range.end },
  }));
}
/** What an interface asks for has no box of its own. */
function promised(body: CodeNode | undefined, spec: Spec, read: Reader, steps: CommonSteps): Held[] {
  return (body?.children ?? []).flatMap((node): Held[] => {
    const written = spec.boxes[node.type];
    const rule = typeof written === 'function' ? written.rule : written;
    if (!rule) return [];
    const kind = typeof rule.kind === 'function' ? rule.kind(node, read) : rule.kind;
    if (kind !== 'function' || (rule.body ? rule.body(node, read) : field(node, 'body'))) return [];
    const name = read.say(rule.name ? rule.name(node, read) : field(node, 'name'));
    if (!name) return [];
    return [
      {
        kind: 'member',
        label: question(name) || verbPhrase(name) || capital(words(name)),
        range: steps.range(node),
      },
    ];
  });
}
/** What an enum can be. */
function choices(body: CodeNode | undefined, tree: CodeTree, steps: CommonSteps): Held[] {
  const all = (body?.children ?? []).filter((node) =>
    /^(enum_(variant|entry|member_declaration|constant|assignment|case|body_member)|enumerator)$/.test(
      node.type,
    ),
  );
  const [first, last] = [all[0], all[all.length - 1]];
  if (!first || !last) return [];
  const names = withoutSame(
    all.map((node) => {
      const name = field(node, 'name') ?? node.children[0] ?? node;
      return words(
        tree.text.slice(name.start, name.end).toLowerCase() === tree.text.slice(name.start, name.end)
          ? tree.text.slice(name.start, name.end)
          : plainCase(tree.text.slice(name.start, name.end)),
      );
    }),
  );
  return [
    {
      kind: 'state',
      label: `Choose from ${listed(names)}`,
      range: { start: steps.range(first).start, end: steps.range(last).end },
    },
  ];
}
/** `CART_OPEN` and `CART_PAID` are open and paid. */
function withoutSame(names: string[]): string[] {
  const [first = [], ...rest] = names.map((name) => name.split(' '));
  if (rest.length === 0) return names;
  let same = 0;
  while (
    first.length > same + 1 &&
    rest.every((name) => name.length > same + 1 && name[same] === first[same])
  )
    same++;
  return names.map((name) => name.split(' ').slice(same).join(' '));
}
const plainCase = (name: string) => (/^[\p{Lu}\p{N}_]+$/u.test(name) ? name.toLowerCase() : name);
