/** Turns names and conditions from code into plain words. Never adds a meaning the code doesn't show. */
import type { Say } from './model';

const VERBS = new Set(
  `abort accept activate add adjust align allow animate announce append apply archive ask assert assign attach authenticate
  authorize await backup batch begin bind block boot bootstrap bounce break broadcast build bump cache calculate call cancel
  capture cast center change charge check choose clamp clean clear click clone close collapse collect combine commit compare
  compile complete compose compress compute configure confirm connect consume convert copy count crawl create crop cut debounce
  debug decode decrease decrement decrypt dedupe define delay delete deliver denormalize deploy derive deserialize destroy detach
  detect determine disable disconnect dismiss dispatch display dispose divide download drag drain draw drop dump edit eject emit empty
  enable encode encrypt end enqueue ensure enter escape estimate evaluate evict exclude execute exit expand expect expire export
  extend extract fail fetch fill filter finalize find finish fire fit fix flash flatten flip flush focus fold follow force
  forget fork format forward free freeze gather generate get give go grab grant group grow guard guess handle hash hide highlight hold
  hydrate identify ignore import include increase increment index infer inject insert inspect install interpolate intersect invalidate
  invite invoke issue join jump keep kill launch lay leave limit link list listen load locate lock log login logout look loop lower make
  map mark match measure merge migrate minify mix mock modify monitor mount move mutate narrow navigate normalize notify observe offer
  omit open order organize pack pad paint parse partition paste patch pause perform persist pick pin ping place play poll pop populate post
  prefetch prepare prepend preload press preview print process produce promote prompt prune publish pull purge push put query queue quit
  quote raise randomize rank read rebuild receive recompute reconcile reconnect record recover redirect redo reduce refetch refresh
  register reject release reload remove rename render reopen reorder repair repeat replace replay reply report request require rerun reset
  resize resolve respond rest restart restore resume retrieve retry return reveal reverse revert revoke rewrite rollback rotate round route
  run sample sanitize save scale scan schedule scroll search seed seek select send separate serialize serve set settle setup shift show
  shrink shuffle shut sign simplify skip slice slide smooth snap solve sort spawn split spread stage start steal stop store strip
  stringify submit subscribe substitute subtract sum summarize suspend swap switch sync take tear tell terminate test throttle throw tick tidy toggle defer mirror propagate inherit seal hoist inline encourage
  tokenize touch trace track train transfer transform translate traverse trigger trim truncate try tune turn undo unlink unlock unmount
  unpack unregister unsubscribe unwrap unzip update upgrade upload upsert use validate verify visit wait wake walk warm warn watch wipe wrap
  write zip zoom`.split(/\s+/),
);
/** Words after a verb that don't take "the": `round to five`, `go back`, `reset all`. */
const NO_ARTICLE = new Set(
  `a after again all an and any around as at away back before by down each every everything first for forward from if in into it itself
  last many more my next nothing now off on once one or out over some that the their them this through to today together tomorrow
  two under until up via when with without yesterday your`.split(/\s+/),
);
const CAPITALS = new Set(
  'ai api aws cdn cli cpu css csv db dns dom gpu html http https id ids io ip json jwt mcp pdf rpc sdk sql ssl sso svg tls ui uri url urls utc utf uuid ux xml yaml'.split(
    ' ',
  ),
);
/** Words that describe a state, so "it's running" rather than "there's a running". */
const STATES = new Set(
  `active alive allowed asleep available awake blank broken busy checked chosen clean closed complete dark dead dirty disabled done down
  empty enabled equal expanded expired external failed final finished free fresh full hidden idle inline internal invalid last late
  local locked mounted muted new offline ok on online open optional paid paused pending pressed primary private public quiet ready
  readonly recursive required reversed running same selected silent sorted stale strict stuck success typed valid verbose visible
  waiting`.split(/\s+/),
);
const STATE_NOUNS = new Set(
  'string ring thing king spring wing building setting settings heading ping rating listing meaning'.split(
    ' ',
  ),
);

export function wordsIn(name: string): string[] {
  // That someone may wait for it says nothing about what it does.
  const clean = name.replace(/^[_$#]+|[_$]+$/g, '').replace(/(?<=\p{Ll})Async$/u, '');
  if (!clean) return [name];
  // A shouted constant is read like any other name.
  const plain = /^[A-Z0-9_]+$/.test(clean) && clean.length > 1 ? clean.toLowerCase() : clean;
  return (
    plain
      .replace(/([a-z\d])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      // `Enter2D` is about two dimensions.
      .replace(/([a-z])([23]) D(?=\s|$)/g, '$1 $2D')
      .split(/[\s_$-]+/)
      .filter(Boolean)
      .map((word) => {
        const low = word.toLowerCase();
        if (!CAPITALS.has(low)) return low;
        // `ids` is "IDs", but `dns` and `css` have no plural in them.
        return /^(ids|uris|urls)$/.test(low) ? `${low.slice(0, -1).toUpperCase()}s` : low.toUpperCase();
      })
  );
}
/** `onChoose` stays as it is: it's the name of something to call, not a sentence. */
export const words = (name: string) => (/^on[A-Z]/.test(name) ? name : wordsIn(name).join(' '));
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const isVerb = (word: string) => VERBS.has(word.toLowerCase());

export function listed(items: string[], most = 3): string {
  const shown = items.length > most ? items.slice(0, most - 1) : items;
  const rest = items.length - shown.length;
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`;
  if (shown.length < 2) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

const NOT_PLURAL = new Set(
  'alias atlas bias canvas chaos class does focus gas has is its news pos status this was yes always'.split(
    ' ',
  ),
);
const isPlural = (word: string) => /[^s]s$/.test(word) && !/(us|is)$/.test(word) && !NOT_PLURAL.has(word);

/** Is this name worth saying, or only a stand-in like `x`, `i` or `el`? */
export const isTelling = (name: string) =>
  name.length > 2 &&
  !/^(tmp|temp|val|value|obj|arr|res|ret|foo|bar|baz|elem|item|data|args|opts|acc|cur|curr|prev|idx|str|num|fn|cb|ctx|evt|event|err|error)$/i.test(
    name,
  );

const quote = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return `"${flat.length > 28 ? `${flat.slice(0, 25).trimEnd()}...` : flat}"`;
};

/** Methods that give back the same thing in another form. */
const SAME_THING =
  /^(trim(Start|End)?|toLowerCase|toUpperCase|lower|upper|strip|lstrip|rstrip|toString|to(ISO|Date|Locale\w*)String|valueOf|getTime|slice|values|copy|clone|flat|normalize|json|text|decode|encode)$/;

/** An expression as a thing: `timer.left` is "timer left". Empty when it has no short name. */
export function thing(say: Say | undefined): string {
  if (!say) return '';
  switch (say.t) {
    case 'name':
      return say.name === 'this' || say.name === 'self' ? 'this' : words(say.name);
    case 'member': {
      const of = thing(say.of);
      if (['current', 'value', 'data', 'state', 'props'].includes(say.name) && of && of !== 'this') return of;
      const own = words(say.name);
      const isSilent = !of || of === 'this' || ['props', 'state', 'options', 'config', 'module'].includes(of);
      if (say.name === 'length' || say.name === 'size') return isSilent ? own : `the number of ${of}`;
      return isSilent || own.startsWith(of) ? own : `${of} ${own}`;
    }
    case 'index': {
      const of = thing(say.of);
      if (say.at.t === 'text') return of ? `${of} ${words(say.at.value)}` : words(say.at.value);
      if (say.at.t === 'number' && of) {
        if (say.at.value === '0') return `the first of ${of}`;
        if (say.at.value === '-1') return `the last of ${of}`;
      }
      return !of || isPlural(of.split(' ').pop() ?? '') ? `one of ${of || 'them'}` : `part of ${of}`;
    }
    case 'call': {
      const { fn, args } = say;
      if (say.made) {
        const kind = nameOf(fn);
        if (kind === 'Date') return args[0] ? thing(args[0]) : 'now';
        return words(kind);
      }
      if (fn.t === 'member') {
        const of = thing(fn.of);
        if (SAME_THING.test(fn.name)) return of;
        if (fn.name === 'filter' && of) return `${of} that fit`;
        if (/^(entries|items|keys|enumerate)$/.test(fn.name)) return of === 'object' ? thing(args[0]) : of;
        if (/^(sort|toSorted|sorted|reverse|toReversed|concat)$/.test(fn.name)) return of;
        if (fn.name === 'get' && args[0]) return args[0].t === 'text' ? words(args[0].value) : thing(args[0]);
      }
      if (fn.t === 'name') {
        if (
          /^(String|Number|Boolean|str|int|float|list|tuple|set|sorted|reversed|enumerate|Array)$/.test(
            fn.name,
          ) &&
          args[0]
        ) {
          return thing(args[0]);
        }
        if (fn.name === 'len' && args[0]) return `the number of ${thing(args[0])}`;
      }
      const [verb, ...rest] = wordsIn(fn.t === 'name' || fn.t === 'member' ? fn.name : '');
      if (verb && isVerb(verb) && rest.length > 0) return NO_ARTICLE.has(rest[0] ?? '') ? '' : rest.join(' ');
      // `tone.connect(volume)` gives back something about the tone.
      if (fn.t === 'member' && verb && isVerb(verb)) return thing(fn.of);
      return fn.t === 'name' && !isVerb(verb ?? '') && !/^(to|as|is|has|can)[A-Z]/.test(fn.name)
        ? words(fn.name)
        : '';
    }
    case 'text':
      return quote(say.value);
    case 'number':
      return say.value;
    case 'word':
      return say.value;
    case 'list':
      return say.items.length === 0 ? 'an empty list' : '';
    case 'object':
      return say.keys.length === 0 ? 'nothing yet' : '';
    case 'template': {
      const text = textOf(say);
      return text ? quote(text) : '';
    }
    case 'markup':
      return say.root.isOwn ? words(say.root.name.split('.').pop() ?? '') : '';
    default:
      return '';
  }
}

/** Text with its values named: "tea name is ready". Empty when that says nothing. */
export function textOf(say: Say): string {
  if (say.t === 'text') return say.value;
  if (say.t !== 'template') return '';
  let isTold = false;
  const text = say.pieces
    .map((piece) => {
      if (typeof piece === 'string') {
        if (/\p{L}{2}/u.test(piece)) isTold = true;
        return piece;
      }
      const name = piece.t === 'name' || piece.t === 'member' ? thing(piece) : '';
      if (name) isTold = true;
      return name || '…';
    })
    .join('');
  return isTold ? text.replace(/\s+/g, ' ').trim() : '';
}

/** The name of a call or a function, if it has one. */
export function nameOf(say: Say): string {
  if (say.t === 'name' || say.t === 'member') return say.name;
  if (say.t === 'call') return nameOf(say.fn);
  return '';
}

// Conditions

const isEmptyCheck = (say: Say): Say | undefined => {
  if (say.t === 'member' && (say.name === 'length' || say.name === 'size')) return say.of;
  if (say.t === 'call' && say.fn.t === 'name' && say.fn.name === 'len') return say.args[0];
  return undefined;
};

function emptiness(of: Say, isEmpty: boolean): string {
  const name = thing(of) || 'it';
  const last =
    name
      .replace(/ that fit$/, '')
      .split(' ')
      .pop() ?? '';
  if (isPlural(last)) return isEmpty ? `there are no ${name}` : `there are ${name}`;
  return isEmpty ? `${name} is empty` : `${name} isn't empty`;
}

const OPPOSITE: Record<string, string> = {
  '==': '!=',
  '===': '!==',
  '!=': '==',
  '!==': '===',
  '<': '>=',
  '>=': '<',
  '>': '<=',
  '<=': '>',
};

/** A condition as it follows "if": "there are no brews". */
export function condition(say: Say, isNot = false): string {
  switch (say.t) {
    case 'not':
      return condition(say.of, !isNot);
    case 'word':
      return (say.value === 'true') !== isNot ? 'always' : 'never';
    case 'pair': {
      if (say.op === '&&' || say.op === '||') {
        const all: Say[] = [];
        const gather = (at: Say) => {
          if (at.t === 'pair' && at.op === say.op) {
            gather(at.a);
            gather(at.b);
          } else all.push(at);
        };
        gather(say);
        // Not (a and b) is: not a, or not b.
        const joiner = (say.op === '&&') !== isNot ? ' and ' : ' or ';
        const parts = [...new Set(all.map((at) => condition(at, isNot)))];
        if (parts.length > 3)
          return `${parts.slice(0, 2).join(joiner)}${joiner}${parts.length - 2} more things hold`;
        return parts.join(joiner);
      }
      if (say.op === '??') return condition(say.a, isNot);
      return comparison(say.op, say.a, say.b, isNot);
    }
    case 'type': {
      const name = thing(say.of) || 'it';
      const isIt = Boolean(say.not) === isNot;
      if (say.name === 'undefined') return isIt ? `${name} is missing` : `${name} is there`;
      const article = /^[aeiou]/i.test(say.name) ? 'an' : 'a';
      return `${name} ${isIt ? 'is' : "isn't"} ${article} ${say.name}`;
    }
    case 'call':
      return called(say, isNot);
    case 'name':
      return stated(say.name, '', isNot);
    case 'member': {
      const list = isEmptyCheck(say);
      if (list) return emptiness(list, isNot);
      // What a ref holds, by the name of the ref.
      if (say.name === 'current') return condition(say.of, isNot);
      const of = thing(say.of);
      return stated(say.name, of === 'this' ? '' : of, isNot);
    }
    case 'index': {
      const key = say.at.t === 'number' ? '' : thing(say.at);
      const of = thing(say.of);
      if (key && of) return isNot ? `${of} doesn't have ${key}` : `${of} has ${key}`;
      const name = thing(say) || of || 'it';
      return isNot ? `${name} is missing` : `${name} is there`;
    }
    case 'phrase':
      return isNot ? `it isn't so that ${say.words}` : say.words;
    case 'other':
      return say.code.length <= 40
        ? `${isNot ? 'not ' : ''}${say.code}`
        : isNot
          ? "that isn't so"
          : 'that is so';
    default: {
      const name = thing(say);
      if (name) return isNot ? `there's no ${name}` : `there's ${name}`;
      return isNot ? "that isn't so" : 'that is so';
    }
  }
}

/** A name used as a condition: `isOpen`, `running`, `user`. */
function stated(name: string, of: string, isNot: boolean): string {
  if (/^on[A-Z]/.test(name)) return `${name} is ${isNot ? 'missing' : 'there'}`;
  const list = wordsIn(name);
  const [first = '', ...rest] = list;
  const who = of || 'it';
  const more = rest.join(' ');
  if (more) {
    if (first === 'are' && rest.length > 1 && STATES.has(rest[rest.length - 1] ?? '')) {
      return `${rest.slice(0, -1).join(' ')} ${isNot ? "aren't" : 'are'} ${rest[rest.length - 1]}`;
    }
    if (first === 'is' || first === 'are' || first === 'was') {
      return `${who} ${isNot ? (first === 'was' ? "wasn't" : "isn't") : first === 'was' ? 'was' : 'is'} ${withArticle(rest)}`;
    }
    if (first === 'has' || first === 'have') return `${who} has ${isNot ? 'no ' : ''}${more}`;
    if (first === 'can' || first === 'should' || first === 'will' || first === 'must' || first === 'did') {
      const no: Record<string, string> = {
        can: "can't",
        should: "shouldn't",
        will: "won't",
        must: "mustn't",
        did: "didn't",
      };
      return `${who} ${isNot ? no[first] : first} ${more}`;
    }
    if (first === 'needs' || first === 'wants' || first === 'allows' || first === 'supports') {
      return isNot ? `${who} doesn't ${first.slice(0, -1)} ${more}` : `${who} ${first} ${more}`;
    }
  }
  const last = list[list.length - 1] ?? '';
  if (
    !of &&
    list.length === 1 &&
    /^(chosen|selected|picked|found|matched|checked|pressed|highlighted|hovered)$/.test(last)
  ) {
    return `${isNot ? 'nothing' : 'something'} is ${last}`;
  }
  const isState = STATES.has(last) || (/(ed|ing)$/.test(last) && last.length > 4 && !STATE_NOUNS.has(last));
  if (isState) {
    const subject = list.length > 1 ? list.slice(0, -1).join(' ') : who;
    return `${subject} ${isNot ? "isn't" : 'is'} ${last}`;
  }
  const full = list.join(' ');
  if (of)
    return isNot ? `${of} has no ${full}` : `${of} has ${isPlural(last) ? '' : `${article(full)} `}${full}`;
  if (isPlural(last)) return isNot ? `there are no ${full}` : `there are ${full}`;
  if (!isTelling(name)) return isNot ? `${full} is missing` : `${full} is there`;
  return isNot ? `there's no ${full}` : `there's ${article(full)} ${full}`;
}
const article = (text: string) =>
  /^[aeiou]/i.test(text) && !/^(use|uni|one|URL|UI|UU)/.test(text) ? 'an' : 'a';
const withArticle = (rest: string[]) => {
  const last = rest[rest.length - 1] ?? '';
  const text = rest.join(' ');
  if (STATES.has(last) || isPlural(last) || /(ed|ing|ble|ful|al|ic|ive|ous|ly|y|ent|ant|id|er)$/.test(last))
    return text;
  if (NO_ARTICLE.has(rest[0] ?? '')) return text;
  return `${article(text)} ${text}`;
};

function comparison(opIn: string, a: Say, b: Say, isNot: boolean): string {
  if (opIn === 'in') {
    const what = thing(a) || 'it';
    const where = thing(b) || 'it';
    return isNot ? `${where} has no ${what}` : `${where} has ${what}`;
  }
  if (opIn === 'instanceof') {
    const kind = nameOf(b) || 'that';
    return `${thing(a) || 'it'} ${isNot ? "isn't" : 'is'} ${article(kind)} ${kind}`;
  }
  // `0 < x` reads better as `x > 0`.
  if (
    (a.t === 'number' || a.t === 'text' || a.t === 'word') &&
    b.t !== 'number' &&
    b.t !== 'text' &&
    b.t !== 'word'
  ) {
    const turned: Record<string, string> = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' };
    return comparison(turned[opIn] ?? opIn, b, a, isNot);
  }
  const op = isNot ? (OPPOSITE[opIn] ?? opIn) : opIn;
  const list = isEmptyCheck(a);
  if (list && b.t === 'number') {
    if (b.value === '0' && ['==', '===', '<='].includes(op)) return emptiness(list, true);
    if (b.value === '0' && ['!=', '!==', '>'].includes(op)) return emptiness(list, false);
    if (b.value === '1' && op === '<') return emptiness(list, true);
    if (b.value === '1' && op === '>=') return emptiness(list, false);
    const name = thing(list) || 'it';
    const count: Record<string, string> = {
      '<': `fewer than ${b.value}`,
      '<=': `${b.value} or fewer`,
      '>': `more than ${b.value}`,
      '>=': `at least ${b.value}`,
      '==': `exactly ${b.value}`,
      '===': `exactly ${b.value}`,
    };
    if (isPlural(name.split(' ').pop() ?? '') && count[op]) return `there are ${count[op]} ${name}`;
  }
  const left = thing(a) || shortCode(a) || 'one thing';
  if (b.t === 'word') {
    if (b.value === 'nothing') {
      return op === '==' || op === '===' ? `${left} is missing` : `${left} is there`;
    }
    const isTrue = (b.value === 'true') === (op === '==' || op === '===');
    return condition(a, !isTrue);
  }
  const right = thing(b) || shortCode(b) || 'the other';
  switch (op) {
    case '==':
    case '===':
    case 'is':
      return `${left} is ${right}`;
    case '!=':
    case '!==':
      return `${left} isn't ${right}`;
    case '<':
      return `${left} is less than ${right}`;
    case '<=':
      return b.t === 'number' ? `${left} is ${right} or less` : `${left} is at most ${right}`;
    case '>':
      return `${left} is more than ${right}`;
    case '>=':
      return b.t === 'number' ? `${left} is ${right} or more` : `${left} is at least ${right}`;
    default:
      return isNot ? `there's nothing left of ${left} ${op} ${right}` : `${left} ${op} ${right}`;
  }
}

function called(say: Extract<Say, { t: 'call' }>, isNot: boolean): string {
  const { fn, args } = say;
  const name = nameOf(fn);
  const of = fn.t === 'member' ? thing(fn.of) : '';
  const first = thing(args[0]);
  if (
    /^(hasOwnProperty|hasOwn)$/.test(name) ||
    (name === 'call' && fn.t === 'member' && nameOf(fn.of) === 'hasOwnProperty')
  ) {
    const [holder, key] = args.length > 1 ? [first, thing(args[1])] : [of, first];
    return `${holder || 'it'} ${isNot ? "doesn't have" : 'has'} ${key || 'it'}`;
  }
  if (/^(isNaN|isnan)$/.test(name)) return `${first || 'it'} ${isNot ? 'is' : "isn't"} a number`;
  if (/^(isFinite|isInteger|isSafeInteger)$/.test(name))
    return `${first || 'it'} ${isNot ? "isn't" : 'is'} a whole number`.replace(
      name === 'isFinite' ? 'whole ' : '\u0000',
      '',
    );
  if (fn.t === 'name' && /^(Boolean|bool)$/.test(name) && args[0]) return condition(args[0], isNot);
  if (of && first) {
    const table: Record<string, [string, string]> = {
      includes: [`${of} has ${first}`, `${of} doesn't have ${first}`],
      has: [`${of} has ${first}`, `${of} doesn't have ${first}`],
      startsWith: [`${of} starts with ${first}`, `${of} doesn't start with ${first}`],
      startswith: [`${of} starts with ${first}`, `${of} doesn't start with ${first}`],
      endsWith: [`${of} ends with ${first}`, `${of} doesn't end with ${first}`],
      endswith: [`${of} ends with ${first}`, `${of} doesn't end with ${first}`],
      contains: [`${of} has ${first}`, `${of} doesn't have ${first}`],
      matches: [`${of} matches ${first}`, `${of} doesn't match ${first}`],
      equals: [`${of} is ${first}`, `${of} isn't ${first}`],
    };
    const found = table[name];
    if (found) return isNot ? found[1] : found[0];
    if (name === 'isArray') return `${first} ${isNot ? "isn't" : 'is'} a list`;
    if (name === 'test' || name === 'match') return `${first} ${isNot ? "doesn't match" : 'matches'}`;
  } else if (name === 'test' && first) return `${first} ${isNot ? "doesn't match" : 'matches'}`;
  if (fn.t === 'name' && name === 'isinstance' && args[1]) {
    const kind = words(nameOf(args[1])) || 'that';
    return `${first || 'it'} ${isNot ? "isn't" : 'is'} ${article(kind)} ${kind}`;
  }
  if (name === 'hasattr' && args[1]) return `${first || 'it'} ${isNot ? 'has no' : 'has'} ${thing(args[1])}`;
  if (name === 'callable') return `${first || 'it'} ${isNot ? "can't" : 'can'} be called`;
  const kinds: Record<string, string> = {
    isdir: 'a folder',
    isfile: 'a file',
    islink: 'a link',
    isabs: 'a full path',
  };
  if (kinds[name]) return `${first || of || 'it'} ${isNot ? "isn't" : 'is'} ${kinds[name]}`;
  if (name === 'some' || name === 'any') return `${isNot ? 'none' : 'any'} of ${of || first || 'them'} fit`;
  if (name === 'every' || name === 'all')
    return `${isNot ? 'not all' : 'all'} of ${of || first || 'them'} fit`;
  if (name === 'exists') return `${of || first || 'it'} ${isNot ? "isn't there" : 'is there'}`;
  if (name === 'get' && first) return isNot ? `${first} is missing` : `${first} is there`;
  if (/^(is|has|can|should|will|was|are|must|needs|did|allows)[A-Z_]/.test(name)) {
    const who = fn.t === 'member' && of && of !== 'this' ? of : first;
    return stated(name, who, isNot);
  }
  const said = name ? words(name) : 'it';
  const about = listed(args.map(thing).filter(Boolean), 2);
  return `${said} says ${isNot ? 'no' : 'yes'}${about ? ` for ${about}` : ''}`;
}

export function shortCode(say: Say): string {
  if (say.t === 'other') return say.code.length <= 24 ? say.code : '';
  if (say.t === 'pair' && !['&&', '||', '??'].includes(say.op)) {
    const a = thing(say.a);
    const b = thing(say.b);
    return a && b && a.length + b.length < 30 ? `${a} ${say.op} ${b}` : '';
  }
  return '';
}

// Actions

/** `addBrew` is "Add the brew", `roundToFive` is "Round to five". */
export function verbPhrase(name: string): string {
  const [verb = '', ...rest] = wordsIn(name);
  if (!isVerb(verb)) return '';
  if (rest.length === 0) return capital(verb);
  const [next = ''] = rest;
  const isPlain =
    NO_ARTICLE.has(next) ||
    /(ly|ing)$/.test(next) ||
    /^\d/.test(next) ||
    (rest.length === 1 && STATES.has(next));
  return capital(isPlain ? [verb, ...rest].join(' ') : [verb, 'the', ...rest].join(' '));
}

/** `the timer`, but `"a text"`, `5`, `onDone` and `the first of rows` as they are. */
export const withThe = (text: string) =>
  /^["\d(]|^(an?|the|this|one|nothing|true|false|now) ?\b|^on[A-Z]/.test(text) || text === ''
    ? text
    : `the ${text}`;

/** `isOpen` as a question: "Is it open?" */
export function question(name: string): string {
  const [first = '', ...rest] = wordsIn(name);
  if (rest.length === 0) return '';
  const more = rest.join(' ');
  if (first === 'is' || first === 'was') return `${capital(first)} it ${withArticle(rest)}?`;
  if (first === 'are') return `Are they ${more}?`;
  if (first === 'can' || first === 'should' || first === 'will' || first === 'must')
    return `${capital(first)} it ${more}?`;
  if (first === 'has' || first === 'have') return `Does it have ${more}?`;
  if (first === 'needs' || first === 'wants' || first === 'allows')
    return `Does it ${first.slice(0, -1)} ${more}?`;
  return '';
}
/** "date is today" for a function called `isToday` that takes a date. */
export function claim(name: string, of: string): string {
  return /^(is|has|can|should|was|needs|allows|will)[A-Z_]/.test(name) ? stated(name, of, false) : '';
}

const LIBRARIES =
  /^(os|shutil|fs|fsp|fsPromises|path|re|subprocess|np|pd|torch|math|Math|random|_|lodash|R|ts|React|Object|Array|Reflect|crypto)$/;

export interface Known {
  /** `setLeft` changes `left`, from useState. */
  setters: Map<string, string>;
}

/** What a call does, as a short instruction. Empty when nothing can be said without guessing. */
export function action(input: Say, known: Known): string {
  const say = input;
  if (say.t === 'not') return action(say.of, known);
  if (say.t === 'phrase') return say.words;
  if (say.t !== 'call') return '';
  const { fn, args } = say;
  const name = nameOf(fn);
  const of = fn.t === 'member' ? fn.of : undefined;
  const ofName = of ? nameOf(of) : '';
  const first = thing(args[0]);
  const second = thing(args[1]);

  // `done.current()` calls what the ref holds.
  if (name === 'current' && of) return `Call ${words(nameOf(of))}`;
  if (say.made) return name ? `Make ${article(name)} ${words(name)}` : '';
  const [given] = args;
  if (/^(setState|set|patch|update|merge|assign)$/.test(name) && args.length === 1 && given?.t === 'object') {
    return given.keys.length > 0 ? `Update ${listed(given.keys.map(words))}` : '';
  }
  if (fn.t === 'name') {
    const state = known.setters.get(name);
    if (state) {
      const [value] = args;
      if (value?.t === 'not' && thing(value.of) === words(state)) return `Switch ${words(state)} on or off`;
      const simple =
        value && ['name', 'member', 'text', 'number', 'word', 'list'].includes(value.t) ? thing(value) : '';
      return simple ? `Set ${words(state)} to ${simple}` : `Update ${words(state)}`;
    }
    // `set(names)` turns names into another kind of list, it doesn't set anything.
    if (
      /^(set|list|tuple|dict|frozenset|str|int|float|bool|bytes|sorted|reversed|iter|String|Number|Boolean|BigInt)$/.test(
        name,
      )
    )
      return '';
    if (name === 'fetch') return first ? `Fetch ${first}` : 'Fetch it';
    if (name === 'setTimeout') return second ? `Wait, then go on (${second} ms)` : 'Go on a moment later';
    if (name === 'setInterval') return second ? `Repeat every ${second} ms` : 'Repeat on a timer';
    if (name === 'clearInterval' || name === 'clearTimeout') return 'Stop the timer';
    if (name === 'print') return 'Print a message';
    if (name === 'require' || name === 'super')
      return name === 'super' ? 'Do what the class it extends does' : '';
    if (/^on[A-Z]/.test(name)) return `Call ${name}`;
  }
  if (of) {
    if (/^(localStorage|sessionStorage)$/.test(ofName)) {
      if (name === 'setItem') return 'Save to storage';
      if (name === 'getItem') return 'Read from storage';
      if (name === 'removeItem' || name === 'clear') return 'Remove from storage';
    }
    if (ofName === 'JSON') return name === 'parse' ? 'Read the JSON' : 'Write it as JSON';
    if (ofName === 'json') return /^loads?$/.test(name) ? 'Read the JSON' : 'Write it as JSON';
    if (ofName === 'console' || ofName === 'logger' || ofName === 'logging') {
      return name === 'error' || name === 'warn' || name === 'warning'
        ? `Log ${name === 'error' ? 'an error' : 'a warning'}`
        : 'Log a message';
    }
    if (ofName === 'Promise' && /^(all|allSettled)$/.test(name)) return 'Wait for all of them';
    if (ofName === 'Object' && name === 'assign') return first ? `Update ${first}` : '';
    const whole = thing(of);
    // `os.unlink(name)` does something to the name, not to os.
    const isLibrary =
      LIBRARIES.test(ofName) || (ofName === 'path' && of.t === 'member' && LIBRARIES.test(nameOf(of.of)));
    const target = whole === 'this' || isLibrary ? '' : whole;
    const into = target ? ` to ${target}` : '';
    switch (name) {
      case 'push':
      case 'append':
      case 'unshift':
      case 'add':
        return first ? `Add ${first}${into}` : target ? `Add to ${target}` : 'Add it';
      case 'extend':
        return first ? `Add ${first}${into}` : target ? `Add to ${target}` : '';
      case 'set':
        return first && args.length > 1
          ? `Remember ${first}${target ? ` in ${target}` : ''}`
          : target
            ? `Set ${target}`
            : '';
      case 'delete':
        return first ? `Remove ${first}${target ? ` from ${target}` : ''}` : '';
      case 'get':
        return first ? `Get ${first}${target ? ` from ${target}` : ''}` : `Get ${target}`;
      case 'addEventListener':
      case 'on':
        return first ? `Listen for ${first}` : '';
      case 'removeEventListener':
      case 'off':
        return first ? `Stop listening for ${first}` : '';
      case 'preventDefault':
        return 'Stop what the browser would do';
      case 'stopPropagation':
        return 'Keep the event here';
      case 'querySelector':
      case 'getElementById':
      case 'querySelectorAll':
        return first ? `Find ${first} on the page` : '';
      case 'forEach':
      case 'map':
        return target ? `Go through ${target}` : '';
      case 'filter':
      case 'find':
        return target ? `Pick from ${target}` : '';
      case 'sort':
        return target ? `Sort ${target}` : '';
      case 'join':
        if (isLibrary && first && second) return `Join ${first} and ${args.length > 2 ? 'more' : second}`;
        return target ? `Join ${target}` : '';
      case 'split':
        return target ? `Split ${target}` : '';
      case 'catch':
      case 'finally':
      case 'then':
        return action(of, known);
      default:
    }
    if (/^[A-Z]?[a-z]*$/.test(name) && isVerb(name)) {
      // A verb alone does something to what stands before the dot: `timer.reset()`.
      const takes =
        /^(write|send|save|emit|print|draw|render|publish|post|insert|store|play|show|say|load|read|dispatch)$/.test(
          name,
        );
      if (takes && first && args[0]?.t !== 'object' && args[0]?.t !== 'function')
        return `${capital(name)} ${withThe(first)}`;
      if (!target) {
        if (whole === 'this' && !first) return capital(name);
        if (isLibrary) return first ? `${capital(name)} ${withThe(first)}` : '';
        return first && isTelling(first)
          ? `${capital(name)} ${withThe(first)}`
          : whole === 'this'
            ? capital(name)
            : '';
      }
      if (/^(replace|replaceAll|sub)$/.test(name)) return `Replace parts of ${target}`;
      return `${capital(name)} ${withThe(target)}`;
    }
  }
  const into = /^(?:to|as)([A-Z_].*)$/.exec(name)?.[1];
  if (into && first) return `Turn ${first} into ${words(into)}`;
  if (/^(is|has|can|should)[A-Z_]/.test(name)) return `Check if ${called(say, false)}`;
  const phrase = verbPhrase(name);
  if (phrase) {
    if (
      !phrase.includes(' ') &&
      !/^(listen|go|wait|look|sleep)$/i.test(phrase) &&
      first &&
      args[0]?.t !== 'object'
    ) {
      return `${phrase} ${withThe(first)}`;
    }
    return phrase;
  }
  if (!name) return '';
  if (/^on[A-Z]/.test(name)) return `Call ${name}`;
  if (/^use[A-Z]/.test(name)) return `Use ${words(name.slice(3))}`;
  return `Run ${words(name)}`;
}

/** "Load the teas and give them back" */
export function andGive(phrase: string): string {
  const last = phrase.split(' ').pop() ?? '';
  return `${phrase} and give ${isPlural(last) ? 'them' : 'it'} back`;
}
