/**
 * Code reduced to what's needed to talk about it. TypeScript and Python are both turned into this,
 * so labels sound the same whatever the language.
 */
import type { Range } from '../../../shared';

export type Say =
  | { t: 'name'; name: string }
  | { t: 'member'; of: Say; name: string }
  | { t: 'index'; of: Say; at: Say }
  | { t: 'call'; fn: Say; args: Say[]; made?: boolean }
  | { t: 'text'; value: string }
  | { t: 'number'; value: string }
  | { t: 'word'; value: 'true' | 'false' | 'nothing' }
  | { t: 'not'; of: Say }
  | { t: 'pair'; op: string; a: Say; b: Say }
  | { t: 'type'; of: Say; name: string; not?: boolean }
  | { t: 'list'; items: Say[] }
  | { t: 'object'; keys: string[] }
  | { t: 'function'; params: string[]; body: Step[]; range: Range }
  | { t: 'choice'; when: Say; yes: Say; no: Say }
  /** Text with values in it: words and values in order. */
  | { t: 'template'; pieces: Array<Say | string> }
  /** Anything built out of tags. */
  | { t: 'markup'; root: Tag }
  /** A list made from another list: `[f(x) for x in rows if x]`. */
  | { t: 'each'; of: Say; names: string[]; body: Say; when?: Say }
  /** A call that is already in words: "Read the JSON". */
  | { t: 'phrase'; words: string }
  | { t: 'other'; code: string };

export interface Tag {
  /** `li`, `TeaTin`, '' for a fragment, `{}` for a value shown as text. */
  name: string;
  isOwn: boolean;
  range: Range;
  text?: string;
  /** Said by the element itself: aria-label, alt, title, placeholder. */
  label?: string;
  type?: string;
  children: Tag[];
  /** Shown only when, or once for each. */
  when?: { cond: Say; no: boolean };
  each?: { of: Say; names: string[] };
  shows?: Say;
}

export type Step = {
  range: Range;
  /** The comment right above, first sentence. */
  comment?: string;
  /** A blank line or a comment came before. */
  gap: boolean;
} /** `aside` when nobody waits for it: `go save()`. */ & (
  | { s: 'do'; what: Say; aside?: boolean }
  | { s: 'make'; names: string[]; from: Say | undefined; taken: boolean }
  | { s: 'set'; target: Say; op: string; value: Say }
  | { s: 'if'; cond: Say; yes: Step[]; no: Step[]; yesRange: Range; noRange?: Range; inline?: boolean }
  | { s: 'each'; names: string[]; of: Say; body: Step[] }
  | { s: 'count'; name: string; from: Say; to: Say; body: Step[] }
  | { s: 'while'; cond: Say; body: Step[] }
  | { s: 'try'; body: Step[]; caught?: { range: Range; body: Step[] }; last?: { range: Range; body: Step[] } }
  /** With `waits`, the values are where something may come from: `select` in Go. */
  | { s: 'switch'; waits?: boolean; on: Say; cases: Array<{ range: Range; values: Say[]; body: Step[] }> }
  /** `brief` for `() => save()`, which may give something back or may just do it. */
  | { s: 'return'; what?: Say; brief?: boolean }
  | { s: 'throw'; what?: Say }
  /** `break`, or `continue` when it goes on with the next one. */
  | { s: 'stop'; next: boolean }
  | { s: 'skip' }
  | { s: 'function'; name: string; params: string[]; body: Step[]; doc?: string }
  | { s: 'with'; what: Say; names: string[]; body: Step[] }
  | { s: 'delete'; what: Say }
);

/** What a function takes in, does and is, ready to be taken apart. */
export interface Subject {
  kind: 'function' | 'component' | 'hook';
  name: string;
  /** Setters from useState in the functions around this one: `setLeft` changes `left`. */
  setters?: Map<string, string>;
  params: { names: string[]; range: Range } | null;
  body: Step[];
}

/** A step before its place is known. */
export type Plain<T> = T extends unknown ? Omit<T, 'range' | 'gap' | 'comment'> : never;
