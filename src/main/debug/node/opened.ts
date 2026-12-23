/** What can be looked into: scopes, objects, lists. Hands out references and follows them. */
import { AppError, type DebugValue } from '../../../shared';
import type { DriverScope } from '../driver';
import type { Protocol } from './protocol';
import { type Frame, type Thread, Thrown } from './thread';
import { asArgument, hasInside, quote, sizeIn, wordsFor } from './values';

type Remote = Protocol.RemoteObject;
type Property = Protocol.PropertyDescriptor;

type Opened = { thread: Thread; group: string } & (
  | { kind: 'object'; object: Remote }
  | { kind: 'scope'; frame: Protocol.CallFrame; index: number; extra: DebugValue[] }
  | { kind: 'lazy'; owner: Remote; name: string }
);

/** Values that outlive a stop: answers, and what the program wrote down. */
export const LASTING = 'asked';
/** Older ones are forgotten, so a long session doesn't hold on to everything the program ever had. */
const MOST_LASTING = 2000;

const SCOPES: Record<Protocol.Scope['type'], string> = {
  local: 'Local',
  block: 'Block',
  closure: 'Closure',
  catch: 'Catch',
  module: 'Module',
  script: 'Script',
  eval: 'Eval',
  with: 'With',
  global: 'Global',
};
const HIDDEN =
  /^\[\[(Prototype|Scopes|FunctionLocation|Entries|IsGenerator|ArrayBufferData|ArrayBufferByteLength)\]\]$/;
/** What Node puts around every file. Real, and never what someone is looking for. */
const WRAPPER = new Set(['exports', 'require', 'module', '__filename', '__dirname']);

const SLICE = `function (from, count) {
  var list = [], end = Math.min(this.length, from + count);
  for (var i = from; i < end; i++) list.push(i in this ? this[i] : undefined);
  return list;
}`;
const ENTRIES = `function (from, count) {
  var isMap = Object.prototype.toString.call(this) === '[object Map]' || this instanceof Map;
  var keys = [], values = [], i = 0, all = isMap ? Map.prototype.entries.call(this) : Set.prototype.values.call(this);
  for (var one of all) {
    if (i >= from + count) break;
    if (i++ < from) continue;
    if (isMap) { keys.push(one[0]); values.push(one[1]); } else values.push(one);
  }
  return isMap ? [values, keys] : [values];
}`;
const GET = 'function (name) { return this[name]; }';
const SET = 'function (name, value) { this[name] = value; return this[name]; }';

export class OpenedValues {
  private all = new Map<string, Opened>();
  private last = 0;

  private keep(one: Opened): string {
    const ref = `v${++this.last}`;
    this.all.set(ref, one);
    if (one.group === LASTING && this.last % 200 === 0) this.tidy();
    return ref;
  }
  private tidy() {
    const lasting = [...this.all].filter(([, one]) => one.group === LASTING);
    for (const [ref] of lasting.slice(0, Math.max(0, lasting.length - MOST_LASTING))) this.all.delete(ref);
  }
  /** The program went on, so what was found while it stood still may be different by now. */
  forget(thread: Thread, everything = false) {
    for (const [ref, one] of this.all) {
      if (one.thread === thread && (everything || one.group !== LASTING)) this.all.delete(ref);
    }
  }
  private need(ref: string): Opened {
    const one = this.all.get(ref);
    if (one && !one.thread.over) return one;
    throw new AppError('value-gone', 'That value is from before. The program went on since then.');
  }

  value(thread: Thread, name: string, object: Remote, group: string, canSet = false): DebugValue {
    const opens =
      hasInside(object) && (object.type !== 'function' || object.description?.startsWith('class'));
    return {
      ref: opens ? this.keep({ kind: 'object', thread, object, group }) : null,
      name,
      ...wordsFor(object),
      ...(canSet ? { canSet: true } : {}),
    };
  }

  scopes(thread: Thread, frame: Frame, isTop: boolean, group: string): DriverScope[] {
    const { callFrame } = frame;
    if (!callFrame) return [];
    let around = 0;
    return callFrame.scopeChain
      .map((scope, index): DriverScope => {
        const extra: DebugValue[] = [];
        if (index === 0 && isTop && thread.thrown) {
          extra.push(this.value(thread, 'thrown', thread.thrown, group));
        }
        if (index === 0 && callFrame.returnValue && callFrame.returnValue.type !== 'undefined') {
          extra.push(this.value(thread, 'returns', callFrame.returnValue, group));
        }
        // `this` belongs to the function, not to a block in it.
        if (scope.type === 'local' && callFrame.this.type !== 'undefined') {
          extra.push(this.value(thread, 'this', callFrame.this, group));
        }
        const big = scope.type === 'global' || scope.type === 'script';
        if (scope.type === 'closure') around++;
        return {
          ref: this.keep({ kind: 'scope', thread, frame: callFrame, index, extra, group }),
          name: SCOPES[scope.type] + (scope.type === 'closure' && scope.name ? ` (${scope.name})` : ''),
          value: '',
          open: !big && (scope.type !== 'closure' || around === 1) && scope.type !== 'module',
        };
      })
      .filter((scope) => scope !== null);
  }

  async inside(ref: string, from: number, count: number): Promise<{ values: DebugValue[]; more: boolean }> {
    const one = this.need(ref);
    if (one.kind === 'lazy') return { values: [await this.ask(one)], more: false };
    if (one.kind === 'scope') return part(await this.inScope(one), from, count);
    const { object } = one;
    const size = sizeIn(object.description);
    if (size !== undefined && (object.subtype === 'array' || object.subtype === 'typedarray')) {
      return this.inList(one, object, size, from, count);
    }
    if (object.subtype === 'map' || object.subtype === 'set') {
      return this.inEntries(one, object, size ?? 0, from, count);
    }
    return part(await this.properties(one, object, false), from, count);
  }

  private async inScope(one: Opened & { kind: 'scope' }): Promise<DebugValue[]> {
    const scope = one.frame.scopeChain[one.index];
    if (!scope?.object.objectId) return one.extra;
    const { result } = await one.thread.talk.ask('Runtime.getProperties', {
      objectId: scope.object.objectId,
      ownProperties: true,
      generatePreview: true,
    });
    const canSet = ['local', 'closure', 'block', 'catch', 'script', 'module'].includes(scope.type);
    const now = await this.asNow(one, result);
    const values = now
      .filter((p) => scope.type === 'global' || !WRAPPER.has(p.name))
      .filter((p) => !(scope.type === 'local' && p.name === 'arguments'))
      .map((p) =>
        p.value
          ? this.value(one.thread, p.name, p.value, one.group, canSet)
          : p.get && p.get.type !== 'undefined'
            ? this.lazy(one, scope.object, p.name)
            : // Declared further down: it exists, and has nothing in it yet.
              { ref: null, name: p.name, value: 'not set yet', type: 'undefined' },
      );
    if (scope.type === 'global') values.sort((a, b) => a.name.localeCompare(b.name));
    return [...one.extra, ...values];
  }
  /**
   * V8 takes a picture of a function's variables when it stops, and never another. After something was
   * changed, by hand or by a question, each one is asked for by its name.
   */
  private async asNow(one: Opened & { kind: 'scope' }, picture: Property[]): Promise<Property[]> {
    const { thread, frame, index, group } = one;
    if (!thread.paused?.touched || frame.scopeChain[index]?.type === 'global') return picture;
    // By its name only the innermost one can be reached.
    const closer = await Promise.all(
      frame.scopeChain.slice(0, index).map(({ object }) =>
        thread.talk.tell('Runtime.getProperties', {
          objectId: object.objectId as string,
          ownProperties: true,
        }),
      ),
    );
    const hidden = new Set(closer.flatMap((scope) => scope?.result.map(({ name }) => name) ?? []));
    return Promise.all(
      picture.map(async (property) => {
        const { name } = property;
        if (hidden.has(name) || !/^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(name)) return property;
        const options = { frame: frame.callFrameId, look: true, group };
        const value = await thread.evaluate(name, options).catch(() => null);
        return value ? { ...property, value } : property;
      }),
    );
  }
  private lazy(one: Opened, owner: Remote, name: string): DebugValue {
    const ref = this.keep({ kind: 'lazy', thread: one.thread, owner, name, group: one.group });
    return { ref, name, value: '(…)', lazy: true };
  }
  private async ask(one: Opened & { kind: 'lazy' }): Promise<DebugValue> {
    const answer = await one.thread.talk.ask('Runtime.callFunctionOn', {
      functionDeclaration: GET,
      objectId: one.owner.objectId as string,
      arguments: [{ value: one.name }],
      objectGroup: one.group,
      generatePreview: true,
      silent: true,
    });
    const value = this.value(
      one.thread,
      one.name,
      answer.exceptionDetails?.exception ?? answer.result,
      one.group,
    );
    return answer.exceptionDetails ? { ...value, value: `threw ${value.value}` } : value;
  }

  private async inList(one: Opened, object: Remote, size: number, from: number, count: number) {
    const values: DebugValue[] = [];
    if (from < size) {
      const items = await this.slice(one, object, SLICE, from, count);
      const canSet = !Object.isFrozen(object);
      items.forEach((item, i) => {
        values.push(this.value(one.thread, String(from + i), item, one.group, canSet));
      });
    }
    if (from + count < size) return { values, more: true };
    // Whatever else hangs on it comes after its items.
    const rest = await this.properties(one, object, true);
    return { values: [...values, ...rest], more: false };
  }
  private async inEntries(one: Opened, object: Remote, size: number, from: number, count: number) {
    const [items, keys] = await this.call(one, object, ENTRIES, [{ value: from }, { value: count }]).then(
      (both) => Promise.all([this.listed(one, both, '0'), this.listed(one, both, '1')]),
    );
    const isMap = object.subtype === 'map';
    const values = (items ?? []).map((item, i) => {
      const key = keys?.[i];
      const name =
        isMap && key
          ? key.type === 'string'
            ? quote(String(key.value))
            : wordsFor(key).value
          : String(from + i);
      return this.value(one.thread, name, item, one.group);
    });
    const more = from + count < size;
    return { values: more ? values : [...values, ...(await this.properties(one, object, false))], more };
  }
  private async call(one: Opened, object: Remote, code: string, args: Protocol.CallArgument[]) {
    const answer = await one.thread.talk.ask('Runtime.callFunctionOn', {
      functionDeclaration: code,
      objectId: object.objectId as string,
      arguments: args,
      objectGroup: one.group,
      silent: true,
    });
    if (answer.exceptionDetails) throw new AppError('not-readable', "That can't be looked into.");
    return answer.result;
  }
  private async slice(one: Opened, object: Remote, code: string, from: number, count: number) {
    return this.items(one, await this.call(one, object, code, [{ value: from }, { value: count }]));
  }
  private async listed(one: Opened, both: Remote, at: string): Promise<Remote[] | null> {
    const { result } = await one.thread.talk.ask('Runtime.getProperties', {
      objectId: both.objectId as string,
      ownProperties: true,
    });
    const list = result.find((p) => p.name === at)?.value;
    return list ? this.items(one, list) : null;
  }
  private async items(one: Opened, list: Remote): Promise<Remote[]> {
    const { result } = await one.thread.talk.ask('Runtime.getProperties', {
      objectId: list.objectId as string,
      ownProperties: true,
      generatePreview: true,
    });
    return result.filter((p) => /^\d+$/.test(p.name) && p.value).map((p) => p.value as Remote);
  }

  private async properties(one: Opened, object: Remote, restOfList: boolean): Promise<DebugValue[]> {
    const objectId = object.objectId as string;
    const { talk } = one.thread;
    const [own, inherited] = await Promise.all([
      talk.ask('Runtime.getProperties', {
        objectId,
        ownProperties: true,
        generatePreview: true,
        ...(restOfList ? { nonIndexedPropertiesOnly: true } : {}),
      }),
      // Getters of its class. Those are part of the thing, though they're kept somewhere else.
      object.type === 'object' && !object.subtype
        ? talk.tell('Runtime.getProperties', { objectId, ownProperties: false, accessorPropertiesOnly: true })
        : null,
    ]);
    const isError = object.subtype === 'error';
    const shown = own.result.filter((p) =>
      restOfList
        ? !/^(\d+|length)$/.test(p.name)
        : p.name !== '__proto__' &&
          (p.enumerable || (isError && !HIDDEN.test(p.name)) || p.symbol !== undefined),
    );
    const values = shown.map((p) => this.property(one, object, p));
    for (const { name, value } of own.privateProperties ?? []) {
      if (value) values.push(this.value(one.thread, name, value, one.group));
    }
    const has = new Set(own.result.map((p) => p.name));
    for (const p of inherited?.result ?? []) {
      if (has.has(p.name) || p.name === '__proto__' || !p.get || p.get.type === 'undefined') continue;
      values.push(this.lazy(one, object, p.name));
    }
    for (const { name, value } of own.internalProperties ?? []) {
      if (value && !HIDDEN.test(name)) values.push(this.value(one.thread, name, value, one.group));
    }
    return values;
  }
  private property(one: Opened, owner: Remote, p: Property): DebugValue {
    if (!p.value) return this.lazy(one, owner, p.name);
    return this.value(one.thread, p.name, p.value, one.group, p.writable === true && p.symbol === undefined);
  }

  async set(ref: string, name: string, text: string, frame: string | undefined): Promise<DebugValue> {
    const one = this.need(ref);
    const { thread, group } = one;
    const value = await thread.evaluate(text, {
      ...((frame ?? (one.kind === 'scope' ? one.frame.callFrameId : undefined))
        ? { frame: one.kind === 'scope' ? one.frame.callFrameId : (frame as string) }
        : {}),
      group,
    });
    const refused = (why: string) => new AppError('not-set', `${name} couldn't be changed.`, why);
    if (one.kind === 'lazy') throw refused('Open what it belongs to and change it there.');
    if (one.kind === 'scope') {
      await thread.setVariable(one.frame.callFrameId, one.index, name, value).catch((error) => {
        throw refused(error instanceof Error ? error.message : 'The program said no.');
      });
      // V8 answers with nothing, and the frame keeps the old picture of its values, so it's asked again.
      return this.value(thread, name, value, group, true);
    }
    const isMap = one.object.subtype === 'map';
    if (isMap || one.object.subtype === 'set')
      throw refused('Use its own functions for that, such as .set().');
    const answer = await thread.talk.ask('Runtime.callFunctionOn', {
      functionDeclaration: `function (name, value) { 'use strict'; return (${SET}).call(this, name, value); }`,
      objectId: one.object.objectId as string,
      arguments: [{ value: name }, asArgument(value)],
      objectGroup: group,
      generatePreview: true,
      silent: true,
    });
    if (answer.exceptionDetails) {
      throw refused(new Thrown(describeProblem(answer.exceptionDetails), answer.exceptionDetails).message);
    }
    return this.value(thread, name, answer.result, group, true);
  }
}
const describeProblem = (details: Protocol.ExceptionDetails) =>
  details.exception ? wordsFor(details.exception).value : details.text;

function part(all: DebugValue[], from: number, count: number) {
  return { values: all.slice(from, from + count), more: from + count < all.length };
}
