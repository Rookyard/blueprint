/** What LLDB and GDB say, the way people of each language write it. */
import type { DebugLanguage } from '../../../shared';

/** `a<b, c<d, e>>` without the arguments nobody types, whatever is inside them. */
export function dropArguments(type: string, unwanted: RegExp): string {
  let out = '';
  for (let at = 0; at < type.length; ) {
    const comma = /^,\s*/.exec(type.slice(at));
    const rest = comma ? type.slice(at + comma[0].length) : '';
    if (!comma || !unwanted.test(rest)) {
      out += type[at++];
      continue;
    }
    let depth = 0;
    let end = at + comma[0].length;
    for (; end < type.length; end++) {
      const sign = type[end];
      if (depth === 0 && (sign === ',' || sign === '>' || sign === ')')) break;
      if (sign === '<' || sign === '(') depth++;
      else if (sign === '>' || sign === ')') depth--;
    }
    at = end;
  }
  return out;
}

const RUST_NUMBERS: Record<string, string> = {
  'unsigned char': 'u8',
  'signed char': 'i8',
  'unsigned short': 'u16',
  short: 'i16',
  'unsigned int': 'u32',
  int: 'i32',
  'unsigned long long': 'u64',
  'unsigned long': 'u64',
  'long long': 'i64',
  long: 'i64',
  'unsigned __int128': 'u128',
  __int128: 'i128',
  double: 'f64',
  float: 'f32',
  char32_t: 'char',
};
const RUST_NUMBER = new RegExp(`\\b(${Object.keys(RUST_NUMBERS).join('|')})\\b`, 'g');
/** `alloc::vec::Vec<unsigned int, alloc::alloc::Global>` is a `Vec<u32>`. */
const rustType = (type: string) =>
  dropArguments(type, /^(alloc::alloc::Global|std::hash::random::RandomState|std::collections::hash)/)
    .replace(/\benum2\$<(.*)>$/, '$1')
    .replace(/\b(?:[a-z_]\w*::)+(?=[A-Za-z])/g, '')
    .replace(RUST_NUMBER, (name) => RUST_NUMBERS[name] ?? name)
    .replace(/^(.*\S) \*$/, '*$1');
/** `std::__cxx11::basic_string<char, …>` is a `std::string`. */
const cppType = (type: string) =>
  dropArguments(
    type.replace(/\bstd::(__cxx11|__1|__ndk1)::/g, 'std::'),
    /^std::(allocator|char_traits|less|hash|equal_to|default_delete)</,
  )
    .replace(/\b(?:class|struct|enum) (?=\w)/g, '')
    .replace(/\bstd::basic_string<char>/g, 'std::string')
    .replace(/\bstd::__detail::__unique_ptr_t</g, 'std::unique_ptr<')
    .replace(/\s+>/g, '>')
    .replace(/ \[(\d+)\]$/, '[$1]');
export const typeName = (type: string, language: DebugLanguage): string =>
  language === 'rust' ? rustType(type) : language === 'cpp' ? cppType(type) : type;

/** `total(std::vector<Tea> const&)` is `total`, and hashes behind a name mean nothing to anybody. */
export function functionName(name: string, language: DebugLanguage): string {
  const bare = name.replace(/::h[0-9a-f]{16}$/, '').replace(/\{\{?closure(?:_env)?[#$]?\d*\}?\}/g, 'closure');
  if (language !== 'cpp') return bare;
  // From the back, because `operator()(int)` has two pairs of them.
  const tail = bare.replace(/ (const|volatile|noexcept|&&?)+$/, '');
  if (!tail.endsWith(')')) return bare;
  let depth = 0;
  for (let at = tail.length - 1; at > 0; at--) {
    if (tail[at] === ')') depth++;
    if (tail[at] === '(' && --depth === 0) return cppType(tail.slice(0, at)) || bare;
  }
  return bare;
}

/** One plain value: no zeros in front of an address, and a letter once instead of three times. */
export function plainValue(value: string, language: DebugLanguage): string {
  if (/^0x0+$/.test(value)) return { cpp: 'nullptr', zig: 'null', swift: 'nil' }[language as string] ?? '0x0';
  if (/^0x[0-9a-f]+$/i.test(value)) return value.replace(/^0x0+(?=.)/, '0x');
  const letter = /^U\+0x[0-9a-f]+ .*U('.*')$/i.exec(value)?.[1];
  if (letter) return letter;
  // `u8"…"` for texts that say how they're written, and `\\303\\251` from GDB for one letter of them.
  return value
    .replace(/^(?:u8|u|U|L)(?=")/, '')
    .replace(/(?:\\[2-3][0-7]{2})+/g, (bytes) =>
      Buffer.from((bytes.match(/[0-7]{3}/g) ?? []).map((one) => Number.parseInt(one, 8))).toString('utf8'),
    );
}

const CRASHES: Array<[RegExp, string]> = [
  [/SIGSEGV|SIGBUS|EXC_BAD_ACCESS|0xc0000005|Segmentation|Bus error/i, "It used memory that isn't its own"],
  [/SIGFPE|EXC_ARITHMETIC|0xc0000094|Arithmetic/i, 'It divided by zero, or something like it'],
  [/SIGILL|EXC_BAD_INSTRUCTION|0xc000001d|Illegal/i, 'It came to an instruction that no program should run'],
  [/0xc00000fd|stack overflow/i, 'It called itself until there was no room left'],
  [/SIGABRT|EXC_CRASH|Aborted/i, 'It gave up by itself'],
];
/** Signals that mean trouble. Others are ordinary messages between programs. */
export const isCrash = (text: string) =>
  CRASHES.some(([sign]) => sign.test(text)) || /EXC_BREAKPOINT|SIGTRAP|SIGSYS|Exception 0x/.test(text);
export function crashText(text: string): string {
  const name = /SIG[A-Z]+|EXC_[A-Z_]+|0x[Cc][0-9A-Fa-f]{7}/.exec(text)?.[0];
  const words = CRASHES.find(([sign]) => sign.test(text))?.[1];
  const at = /(?:fault address|address)[:=]\s*(0x[0-9a-f]+)/i.exec(text)?.[1];
  const where = !at ? '' : /^0x0*[0-9a-f]{1,3}$/i.test(at) ? ', at a null pointer' : `, at ${at}`;
  return words ? `${words}${where}${name ? ` (${name})` : ''}.` : text;
}
/** What a program said about its own end, from the last lines it wrote. */
export function lastWordsIn(lines: string[]): string | null {
  for (let at = lines.length - 1; at >= 0; at--) {
    const line = lines[at] as string;
    if (/^thread '.*' (?:\(\d+\) )?panicked at /.test(line)) {
      const told: string[] = [];
      // Before Rust 1.73 it was all on one line.
      const old = /panicked at '(.*)', \S+$/.exec(line)?.[1];
      for (const next of old ? [] : lines.slice(at + 1)) {
        if (/^(note: |stack backtrace:|thread ')/.test(next)) break;
        told.push(next);
      }
      return old || told.length ? `panic: ${old ?? told.join('\n').trimEnd()}` : null;
    }
    const thrown = /^terminate called after throwing an instance of '(.*)'/.exec(line)?.[1];
    if (thrown) {
      const what = /^\s*what\(\):\s*(.*)$/.exec(lines[at + 1] ?? '')?.[1];
      return `${cppType(thrown)}${what ? `: ${what}` : ''}`;
    }
    const apple = /terminating (?:due to|with) uncaught exception of type (.*)$/.exec(line)?.[1];
    if (apple) return cppType(apple);
    if (/Assertion .* failed|^Assertion failed: |Fatal error: |^thread \d+ panic: /.test(line))
      return line.trim();
  }
  return null;
}
