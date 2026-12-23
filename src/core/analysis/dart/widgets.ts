/** What a widget shows, as the same tags as everything else that ends up on a screen. */
import type { CommonSteps } from '../common';
import type { Tag } from '../parts/model';
import { type CodeNode, field } from '../tree';

const BLOCKS: Record<string, string> = {
  Text: 'p',
  SelectableText: 'p',
  RichText: 'p',
  Icon: '',
  ListTile: 'li',
  Image: 'img',
  CircleAvatar: 'img',
  Form: 'form',
  TextField: 'input',
  TextFormField: 'input',
  CupertinoTextField: 'input',
  Checkbox: 'input',
  CheckboxListTile: 'input',
  Switch: 'input',
  SwitchListTile: 'input',
  Slider: 'input',
  Radio: 'input',
  DropdownButton: 'select',
  Table: 'table',
  DataTable: 'table',
  AlertDialog: 'dialog',
  SimpleDialog: 'dialog',
  CupertinoAlertDialog: 'dialog',
};
const KINDS: Record<string, string> = {
  Checkbox: 'checkbox',
  CheckboxListTile: 'checkbox',
  Switch: 'checkbox',
  SwitchListTile: 'checkbox',
  Slider: 'range',
  Radio: 'radio',
};
/** What's given under these names is on the screen. */
const SHOWS =
  /^(child|children|body|appBar|title|subtitle|leading|trailing|actions|content|header|footer|label|icon|bottom|bottomNavigationBar|floatingActionButton|drawer|home|slivers|sliver|items|destinations|tabs|flexibleSpace|background|separatorBuilder|itemBuilder|builder|hint|avatar|rows|columns|cells|loading|error|data)$/;

const nameOf = (node: CodeNode, steps: CommonSteps): string | undefined => {
  const at =
    node.type === 'object_creation_expression'
      ? field(node, 'type')
      : node.type === 'call_expression'
        ? field(node, 'function')
        : undefined;
  const name = /^(?:[a-z]\w*\.)?([A-Z]\w*)(?:\.[a-z]\w*)?$/.exec(steps.code(at))?.[1];
  return name;
};
const KNOWN =
  /^(Scaffold|Column|Row|Stack|Center|Padding|Container|SizedBox|Expanded|Flexible|Align|Positioned|Card|Material(App)?|Cupertino\w+|ListView|GridView|CustomScrollView|SingleChildScrollView|Sliver\w+|SafeArea|AppBar|Wrap|\w+Button|InkWell|GestureDetector|\w+Builder|BlocProvider|MultiBlocProvider|\w*Provider|Consumer\d?|Theme|Drawer|TabBar(View)?|PageView|NavigationBar|BottomNavigationBar|Opacity|Clip\w+|DecoratedBox|Animated\w+|Hero|Tooltip|Divider|Spacer|\w+Indicator|Dismissible|Visibility|FractionallySizedBox|ConstrainedBox|AspectRatio|Semantics|Focus|Badge|Chip|WillPopScope|PopScope|IndexedStack|Flex|\w+Transition)$/;

/** Undefined when it isn't a widget as far as anyone can tell. */
export function widgetTag(node: CodeNode, steps: CommonSteps): Tag | undefined {
  const name = nameOf(node, steps);
  if (!name || (!KNOWN.test(name) && BLOCKS[name] === undefined)) return undefined;
  const all = tags(node, steps);
  const [only] = all;
  if (all.length === 1 && only) return only;
  return { name: '', isOwn: false, range: steps.range(node), children: all };
}

function tags(node: CodeNode, steps: CommonSteps): Tag[] {
  const wrap = (children: Tag[], more: Partial<Tag> = {}): Tag => ({
    name: '',
    isOwn: false,
    range: steps.range(node),
    children,
    ...more,
  });
  switch (node.type) {
    case 'list_literal':
      return node.children.flatMap((child) => tags(child, steps));
    case 'spread_element':
      return node.children.flatMap((child) => tags(child, steps));
    case 'if_statement':
    case 'if_element':
    case 'conditional_expression': {
      const [when, yes, no] = [
        field(node, 'condition'),
        field(node, 'consequence'),
        field(node, 'alternative'),
      ];
      if (!when) return [];
      const cond = steps.condition(when);
      return [
        ...(yes ? [wrap(tags(yes, steps), { when: { cond, no: false } })] : []),
        ...(no ? [wrap(tags(no, steps), { when: { cond, no: true } })] : []),
      ].filter((tag) => tag.children.length > 0);
    }
    case 'for_element': {
      const [left, right, body] = [field(node, 'left'), field(node, 'right'), field(node, 'body')];
      if (!body) return [];
      const children = tags(body, steps);
      return left && right
        ? [wrap(children, { each: { of: steps.say(right), names: [steps.code(left)] } })]
        : children;
    }
    case 'function_expression': {
      const body = field(node, 'body');
      if (body?.type !== 'block') return body ? tags(body, steps) : [];
      return tags(body, steps);
    }
    case 'block':
    case 'return_statement':
      return node.children.flatMap((child) => tags(child, steps));
    case 'call_expression':
    case 'object_creation_expression':
      break;
    default:
      return [];
  }
  const name = nameOf(node, steps);
  const args = field(node, 'arguments')?.children.filter((child) => child.type !== 'comment') ?? [];
  if (!name) {
    // `_header(context)`, or `teas.map((tea) => TeaRow(tea))`.
    const fn = field(node, 'function');
    const said = steps.code(fn);
    if (/^_?(build|render|show|make)?[A-Z]?\w*$/.test(said) && /^_|^(build|render)/.test(said))
      return [
        wrap([], { name: said.replace(/^_+(build|render)?|^(build|render)/, '') || said, isOwn: true }),
      ];
    if (fn?.type === 'member_expression') {
      const of = field(fn, 'object');
      const way = steps.code(field(fn, 'property'));
      if (way === 'toList' && of) return tags(of, steps);
      const [make] = args;
      if (way === 'map' && of && make?.type === 'function_expression') {
        const names = steps.namesIn(field(make, 'parameters'));
        return [wrap(tags(make, steps), { each: { of: steps.say(of), names } })];
      }
    }
    return [];
  }
  const labelled = (label: string) =>
    args.find(
      (arg) => arg.type === 'named_argument' && steps.code(arg.children[0]).replace(/\s*:$/, '') === label,
    );
  const shown = args.flatMap((arg) => {
    if (arg.type !== 'named_argument') return /creation|call|list/.test(arg.type) ? tags(arg, steps) : [];
    const label = steps.code(arg.children[0]).replace(/\s*:$/, '');
    const value = field(arg, 'value');
    return value && SHOWS.test(label) ? tags(value, steps) : [];
  });
  const isButton = /Button$/.test(name);
  const known = isButton ? 'button' : BLOCKS[name];
  if (known === '') return [];
  if (known === undefined) return KNOWN.test(name) ? shown : [wrap(shown, { name, isOwn: true })];
  const [first] = args;
  const tag = wrap(shown, { name: known, type: KINDS[name] });
  if (known === 'p' && first && first.type !== 'named_argument') {
    const text = steps.say(first);
    if (text.t === 'text') tag.text = text.value;
    else if (text.t === 'template')
      tag.text = text.pieces.map((piece) => (typeof piece === 'string' ? piece : '…')).join('');
    else if (text.t !== 'function') tag.children = [wrap([], { name: '{}', shows: text })];
  }
  if (known === 'input' || known === 'button') {
    const hint = /(?:labelText|hintText|tooltip|placeholder):\s*(?:const\s+Text\()?['"]([^'"$]+)['"]/.exec(
      steps.code(node),
    )?.[1];
    const words = /^p$/.test(tag.children[0]?.name ?? '') ? tag.children[0]?.text : undefined;
    const said = words ?? hint;
    if (said) {
      tag.label = said;
      if (words) tag.children = tag.children.slice(1);
    }
  }
  if (known === 'li' && labelled('title')) return [tag];
  return [tag];
}
