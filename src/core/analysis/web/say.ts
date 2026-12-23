/** Styles in plain words: "a grid, 3 beside each other", "when pointed at: a shadow". */
import { capital, listed, words } from '../parts/words';
import { commas, type Declaration, isState, type Rule, type Sheet } from './sheet';

const last = (rule: Rule, ...names: string[]): string | undefined =>
  rule.declarations.findLast(({ name }) => names.includes(name))?.value.replace(/\s*!important$/, '');

/** How many columns `repeat(3, 1fr)` and `1fr 2fr` make. */
function columns(value: string): number | 'fit' | undefined {
  const repeat = /^repeat\(\s*(auto-fi(?:ll|t)|\d+)\s*,/.exec(value);
  if (repeat) return repeat[1]?.startsWith('auto') ? 'fit' : Number(repeat[1]);
  if (/repeat|subgrid|var\(|[$@]/.test(value)) return undefined;
  return value
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^()]*(\([^()]*\)[^()]*)*\)/g, 'x')
    .trim()
    .split(/\s+/).length;
}
/** The name behind `var(--ink-soft)` and `$ink-soft`, or a color that's a word. */
function colorName(value: string | undefined): string | undefined {
  const name = /^var\(\s*--([-\w]+)/.exec(value ?? '')?.[1] ?? /^[$@]([-\w]+)$/.exec(value ?? '')?.[1];
  if (name) return words(name.replace(/^(color|clr|c)-/, ''));
  return /^[a-z]+$/.test(value ?? '') &&
    !/^(inherit|initial|unset|none|transparent|currentcolor|revert)$/i.test(value ?? '')
    ? value
    : undefined;
}

function layout(rule: Rule, small?: number): string[] {
  const display = last(rule, 'display');
  const position = last(rule, 'position');
  const cols = columns(last(rule, 'grid-template-columns') ?? '');
  const said: string[] = [];
  if (display === 'none' || last(rule, 'visibility') === 'hidden') said.push('hidden');
  else if (last(rule, 'grid-template-columns') && cols !== undefined && last(rule, 'grid-template-columns')) {
    const beside =
      cols === 'fit'
        ? 'as many beside each other as fit'
        : cols === 1
          ? 'one below the other'
          : `${cols} beside each other`;
    said.push(`a grid, ${beside}${small && small !== cols ? `, ${small} on small screens` : ''}`);
  } else if (/grid/.test(display ?? '')) said.push('a grid');
  else if (/flex/.test(display ?? '')) {
    const isDown = /column/.test(last(rule, 'flex-direction', 'flex-flow') ?? '');
    const wraps = /^wrap|\swrap/.test(last(rule, 'flex-wrap', 'flex-flow') ?? '');
    said.push(isDown ? 'things below each other' : `things in a row${wraps ? ' that can break' : ''}`);
  } else if (/block|inline/.test(display ?? '') && rule.declarations.length === 1) said.push('shown');
  if (position === 'sticky') said.push('staying in view');
  else if (position === 'fixed') said.push('staying in place on the screen');
  else if (position === 'absolute') said.push('placed over what it is in');
  if (/^(auto|scroll)/.test(last(rule, 'overflow', 'overflow-x', 'overflow-y') ?? '')) said.push('scrolling');
  return said;
}
function looks(rule: Rule): string[] {
  const said: string[] = [];
  const back = last(rule, 'background', 'background-color', 'background-image');
  if (back && /gradient\(/.test(back)) said.push('a gradient behind it');
  else if (back && /url\(/.test(back)) said.push('a picture behind it');
  else if (back && !/^(none|transparent|0|inherit)/.test(back)) {
    const name = colorName(back);
    said.push(name ? `${name} behind it` : 'a color behind it');
  }
  const border = last(
    rule,
    'border',
    'border-bottom',
    'border-top',
    'border-left',
    'border-right',
    'outline',
  );
  if (border && !/^(0|none)\b/.test(border))
    said.push(last(rule, 'border', 'outline') ? 'a border' : 'a line');
  else if (last(rule, 'border-color')) said.push('another border color');
  const round = last(rule, 'border-radius');
  if (round && !/^0\b/.test(round))
    said.push(/^(50%|9{3,}|100)/.test(round) ? 'fully round' : 'round corners');
  if (last(rule, 'box-shadow') && last(rule, 'box-shadow') !== 'none') said.push('a shadow');
  return said;
}
function changes(rule: Rule): string[] {
  const said: string[] = [];
  const see = last(rule, 'opacity');
  if (see !== undefined)
    said.push(/^(0|0%)$/.test(see) ? 'see-through' : /^(1|100%)$/.test(see) ? 'fully visible' : 'fainter');
  const moved = last(rule, 'transform', 'translate', 'scale', 'rotate');
  if (moved && moved !== 'none')
    said.push(/scale/.test(moved) || last(rule, 'scale') ? 'in another size' : 'moved a little');
  return said;
}
function letters(rule: Rule): string[] {
  const said: string[] = [];
  const size = last(rule, 'font-size') ?? /\b([\d.]+(?:px|rem|em))\b/.exec(last(rule, 'font') ?? '')?.[1];
  if (size && /^[\d.]+(px|rem|em)$/.test(size))
    said.push(`letters of ${size.replace(/(\d)([a-z])/, '$1 $2')}`);
  else if (size) said.push('its own letter size');
  if (/^(bold|[6-9]00)$/.test(last(rule, 'font-weight') ?? '')) said.push('bold');
  const color = last(rule, 'color');
  if (color) said.push(colorName(color) ? `in ${colorName(color)}` : 'its own text color');
  if (last(rule, 'text-align') === 'center') said.push('centered');
  if (/ellipsis/.test(last(rule, 'text-overflow') ?? '')) said.push('cut off when too long');
  return said;
}
function moves(rule: Rule): string[] {
  const animation = last(rule, 'animation', 'animation-name');
  const name = animation
    ?.split(/\s+/)
    .find(
      (word) =>
        /^[a-zA-Z][-\w]*$/.test(word) && !/^(ease|linear|infinite|both|forwards|none|alternate)/.test(word),
    );
  if (name) return [`playing "${words(name)}"`];
  const change = last(rule, 'transition', 'transition-property');
  return change && !/^none/.test(change) ? ['changing smoothly'] : [];
}

/** Everything a rule does, the most telling first. */
export function ruleInWords(rule: Rule, small?: number): string {
  const seen = looks(rule);
  const [first, ...more] = [
    ...layout(rule, small),
    ...(seen.length > 0 ? [`with ${listed(seen, 4)}`] : []),
    ...changes(rule),
    ...letters(rule),
    ...moves(rule),
  ];
  // "A grid with a border", but "letters of 18 px, bold".
  if (first) {
    const start = first.replace(/^with /, '');
    const isShort = start === first && !first.includes(',');
    return more.reduce(
      (all, next, i) => `${all}${/^with /.test(next) && i === 0 && isShort ? ' ' : ', '}${next}`,
      start,
    );
  }
  const sized = rule.declarations.some(({ name }) =>
    /^(min-|max-)?(width|height|inline-size|block-size)$|^flex|^grid-(area|column|row)/.test(name),
  );
  const spaced = rule.declarations.some(({ name }) =>
    /^(padding|margin|gap|row-gap|column-gap|inset|top|left|right|bottom)/.test(name),
  );
  if (sized) return spaced ? 'its size and the room around it' : 'its size';
  if (spaced) return 'the room around it';
  const names = rule.declarations
    .filter(({ name }) => !/^(--|[$@])/.test(name))
    .map(({ name }) => words(name.replace(/^-\w+-/, '')));
  if (names.length > 0) return listed([...new Set(names)]);
  return rule.declarations.length > 0 ? `its own ${tokens(rule.declarations)}` : '';
}

const MOMENTS: Array<[RegExp, string]> = [
  [/:hover\b/, 'when pointed at'],
  [/:focus(-visible|-within)?\b/, 'when it has the focus'],
  [/:active\b/, 'while it is pressed'],
  [/:disabled\b|\[disabled|\[aria-disabled/, "when it can't be used"],
  [/:checked\b|\[aria-(checked|pressed)/, 'when it is on'],
  [
    /\[aria-selected|\[aria-current|\.(selected|active|current)\b|\.is-(selected|active|current)\b/,
    'when it is the chosen one',
  ],
  [/\[open\]|:popover-open|\[aria-expanded|\.(is-)?(open|expanded|show|visible)\b/, 'when it is open'],
  [/\.(is-)?(hidden|closed|collapsed)\b|\[hidden/, 'when it is closed'],
  [/:invalid\b|\.(is-)?(error|invalid)\b|\[aria-invalid/, 'when something is wrong'],
  [/\.(is-)?loading\b|\[aria-busy/, 'while it loads'],
  [/:empty\b/, 'when it is empty'],
  [/::?(before|after)\b/, 'a small addition'],
  [/::placeholder\b/, 'the words in an empty field'],
  [/::selection\b/, 'selected text'],
  [/::-webkit-scrollbar|::marker|::backdrop/, 'a piece the browser draws'],
  [/:(first|last)-(child|of-type)\b/, 'the first or last one'],
  [/:nth-/, 'some of them'],
  [/\[data-theme|\.dark\b|\.light\b|prefers-color-scheme/, 'in another theme'],
];
/** `.card__title:hover`, seen from a box about `.card`: "its title, when pointed at". */
export function subject(rule: Rule, box: string): string {
  const [first] = commas(rule.head);
  const selector = (first?.text ?? rule.head).replace(/\s+/g, ' ');
  const moment = MOMENTS.find(([sign]) => sign.test(selector))?.[1];
  const bare = selector.replace(/::?[-\w]+(\([^)]*\))?|\[[^\]]*\]/g, '');
  const own = box.replace(/^[.#%]/, '');
  const names = [...bare.matchAll(/[.#%&]([-\w]+)/g)]
    .map((match) => match[1] ?? '')
    .filter((name) => !isState(name));
  const name = names[names.length - 1]?.replace(/^_+/, '');
  const element = /(?:^|[\s>+~&])([a-z][a-z\d]*)$/.exec(bare)?.[1];
  let what = '';
  if (element && (names.length === 0 || /[\s>+~]/.test(bare))) what = ELEMENTS[element] ?? element;
  else if (name && name !== own) {
    const rest = name.startsWith(own) ? name.slice(own.length) : name;
    const isKind = /^--/.test(rest);
    what = `${isKind ? 'the kind called ' : 'its '}${words(rest.replace(/^[-_]+/, ''))}`;
  }
  return [what, moment].filter(Boolean).join(', ');
}
const ELEMENTS: Record<string, string> = {
  a: 'links',
  body: 'the whole page',
  button: 'buttons',
  code: 'code',
  h1: 'the title',
  h2: 'headings',
  h3: 'headings',
  html: 'the whole page',
  img: 'pictures',
  input: 'fields',
  label: 'labels',
  li: 'list items',
  p: 'paragraphs',
  small: 'small text',
  span: 'the words in it',
  strong: 'strong text',
  svg: 'its drawing',
  table: 'tables',
  textarea: 'text fields',
  ul: 'lists',
};

/** "On screens up to 600 px wide" */
export function condition(head: string): string {
  const flat = head.replace(/\s+/g, ' ');
  const size = (sign: RegExp) =>
    sign
      .exec(flat)
      ?.slice(1)
      .find(Boolean)
      ?.replace(/(\d)([a-z])/, '$1 $2');
  const most = size(/max-width:\s*([\d.]+\w+)|width\s*<=?\s*([\d.]+\w+)/);
  const least = size(/min-width:\s*([\d.]+\w+)|width\s*>=?\s*([\d.]+\w+)/);
  const where = /^@container/.test(flat) ? 'Where there is room' : 'On screens';
  if (most && least) return `${where} from ${least} to ${most} wide`;
  if (most)
    return /^@container/.test(flat) ? `Where there is ${most} or less` : `On screens up to ${most} wide`;
  if (least)
    return /^@container/.test(flat) ? `Where there is ${least} or more` : `On screens from ${least} wide`;
  if (/prefers-reduced-motion/.test(flat)) return 'For people who want less motion';
  if (/prefers-color-scheme:\s*dark/.test(flat)) return 'When the computer is set to dark';
  if (/prefers-color-scheme:\s*light/.test(flat)) return 'When the computer is set to light';
  if (/prefers-contrast|forced-colors/.test(flat)) return 'For people who need more contrast';
  if (/\bprint\b/.test(flat)) return 'On paper';
  if (/hover:\s*hover|pointer:\s*fine/.test(flat)) return 'With a mouse';
  if (/pointer:\s*coarse|hover:\s*none/.test(flat)) return 'On a touch screen';
  if (/^@supports/.test(flat)) return 'Where the browser can do it';
  return capital(flat.replace(/^@/, ''));
}
/** What a few variables are for: "colors", "sizes". */
export function tokens(all: Declaration[]): string {
  const kinds = new Map<string, number>();
  for (const { name, value } of all) {
    const kind = /shadow/.test(name)
      ? 'shadows'
      : /font|family/.test(name)
        ? 'fonts'
        : /^#|^(rgb|hsl|oklch|oklab|color|light-dark)|color|ink|paper/.test(value) ||
            /color|ink|accent/.test(name)
          ? 'colors'
          : /^-?[\d.]+(ms|s)\b|cubic-bezier|ease/.test(value)
            ? 'timing'
            : /^-?[\d.]+(px|rem|em|%|vw|vh|ch)?\b|clamp|calc/.test(value)
              ? 'sizes'
              : 'values';
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  return listed([...kinds].sort((a, b) => b[1] - a[1]).map(([kind]) => kind));
}
/** How many columns the same thing has on a small screen. */
export function smallColumns(sheet: Sheet, rule: Rule): number | undefined {
  const [own] = commas(rule.head);
  if (!own) return undefined;
  const look = (at: Rule, isSmall: boolean): number | undefined => {
    for (const child of at.children) {
      const inSmall =
        isSmall || (/^@(media|container)\b/.test(child.head) && /max-width|width\s*</.test(child.head));
      const holds =
        isSmall &&
        commas(child.head).some(({ text }) => text === own.text || (text === '&' && at.parent === rule));
      const found = holds ? columns(last(child, 'grid-template-columns') ?? '') : undefined;
      if (typeof found === 'number' && last(child, 'grid-template-columns')) return found;
      // `@media` right inside of the rule, as SCSS and new CSS have it.
      if (inSmall && at === rule) {
        const direct = last(child, 'grid-template-columns');
        const count = direct ? columns(direct) : undefined;
        if (typeof count === 'number') return count;
      }
      const inner = look(child, inSmall);
      if (inner !== undefined) return inner;
    }
    return undefined;
  };
  return look(sheet.root, false) ?? look(rule, false);
}
