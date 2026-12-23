/** Values the way a person would write them down: `Tea { name: "Assam", minutes: 4, … }`. */
import type { DebugValue } from '../../../shared';
import type { Protocol } from './protocol';

type Remote = Protocol.RemoteObject;
type Preview = Protocol.ObjectPreview;
type Property = Protocol.PropertyPreview;

/** Characters of a text that are shown before its length is said instead. */
const LONG_TEXT = 1000;
/** About how long one line about a thing may get. */
const LONG_LINE = 120;

export const quote = (text: string) => JSON.stringify(text);

function shortText(text: string, limit = LONG_TEXT) {
  if (text.length <= limit) return quote(text);
  return `${quote(text.slice(0, limit)).slice(0, -1)}…" (${text.length.toLocaleString('en-US')} characters)`;
}

/** The first lines of an error, without the list of places it went through. */
export function messageOf(description: string): string {
  const end = description.search(/\n\s+at /);
  return (end === -1 ? description : description.slice(0, end)).trimEnd();
}

function functionName(description: string): string {
  if (/^class\b/.test(description)) return `class ${/^class\s+([\w$]+)/.exec(description)?.[1] ?? ''}`.trim();
  const head = /^(?:async\s+)?(?:function\s*\*?\s*)?([\w$#]*)\s*(\([^)]*\))/.exec(description);
  if (head) return `ƒ ${head[1]}${(head[2] ?? '()').replace(/\s+/g, ' ')}`;
  const arrow = /^(?:async\s+)?([\w$]+)\s*=>/.exec(description);
  return arrow ? `ƒ (${arrow[1]})` : 'ƒ';
}

const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
/** `Tue Dec 22 2026 06:31:11 GMT+0100 (Central European Standard Time)` in a shape that sorts. */
function dateText(description: string): string {
  const parts = /^\w{3} (\w{3}) (\d{2}) (-?\d+) (\d{2}:\d{2}:\d{2}) (GMT[+-]\d{4})/.exec(description);
  if (!parts) return description;
  const month = String(MONTHS.indexOf(parts[1] as string) / 3 + 1).padStart(2, '0');
  return `Date ${parts[3]}-${month}-${parts[2]} ${parts[4]} ${parts[5]}`;
}

const isList = (subtype?: string) => subtype === 'array' || subtype === 'typedarray';
export const sizeIn = (description?: string): number | undefined => {
  const size = /\((\d+)\)$/.exec(description ?? '')?.[1];
  return size === undefined ? undefined : Number(size);
};

function inPreview(property: Property): string {
  const { type, subtype, value = '' } = property;
  if (type === 'string') return shortText(value, 60);
  if (type === 'accessor') return '(…)';
  if (type === 'function') return 'ƒ';
  if (type !== 'object' || subtype === 'null') return value || type;
  if (subtype === 'date') return dateText(value);
  if (subtype === 'error') return messageOf(value).split('\n')[0] ?? '';
  return value === 'Object' ? '{…}' : value;
}
function inEntry(preview: Preview): string {
  if (preview.type === 'string') return shortText(preview.description ?? '', 60);
  if (preview.type === 'object' && preview.subtype !== 'null') return lineOf(preview, 40);
  return preview.description ?? preview.type;
}

/** Puts as many as fit on the line, and three dots for the rest. */
function asMany(items: string[], more: boolean, limit: number): string {
  const shown: string[] = [];
  let length = 0;
  for (const item of items) {
    length += item.length + 2;
    if (shown.length > 0 && length > limit) break;
    shown.push(item);
  }
  if (more || shown.length < items.length) shown.push('…');
  return shown.join(', ');
}
const isIndex = (name: string) => /^\d+$/.test(name);
const key = (name: string) => (/^[\w$#]+$/.test(name) || name.startsWith('Symbol(') ? name : quote(name));

function lineOf(preview: Preview, limit = LONG_LINE): string {
  const { subtype, description = 'Object', overflow, properties, entries } = preview;
  if (subtype === 'null') return 'null';
  if (subtype === 'date') return dateText(description);
  if (subtype === 'regexp') return description;
  if (subtype === 'error') return messageOf(description);
  if (subtype === 'promise') {
    const state = properties.find((p) => p.name === '[[PromiseState]]')?.value;
    const result = properties.find((p) => p.name === '[[PromiseResult]]');
    if (state === 'pending' || !state) return 'Promise { pending }';
    const said = result ? inPreview(result) : '';
    return `Promise { ${state === 'rejected' ? 'rejected: ' : ''}${said} }`;
  }
  if (isList(subtype)) {
    const items = properties.filter((p) => isIndex(p.name)).map(inPreview);
    if ((sizeIn(description) ?? items.length) === 0) return `${description} []`;
    return `${description} [${asMany(items, overflow, limit)}]`;
  }
  const name = description === 'Object' ? '' : `${description} `;
  if (entries) {
    const items = entries.map((entry) =>
      entry.key ? `${inEntry(entry.key)} => ${inEntry(entry.value)}` : inEntry(entry.value),
    );
    return items.length === 0 ? `${name}{}` : `${name}{ ${asMany(items, overflow, limit)} }`;
  }
  // Private fields are there when it's opened. Up here they'd take the place of the ones people know it by.
  const items = properties
    .filter((p) => !p.name.startsWith('#'))
    .map((p) => `${key(p.name)}: ${inPreview(p)}`);
  return items.length === 0 && !overflow ? `${name}{}` : `${name}{ ${asMany(items, overflow, limit)} }`;
}

/** The text, the type and the size of something the program has. */
export function wordsFor(value: Remote): Pick<DebugValue, 'value' | 'type' | 'size'> {
  const { type, subtype, description = '' } = value;
  switch (type) {
    case 'undefined':
      return { value: 'undefined', type };
    case 'string': {
      const text = String(value.value ?? '');
      return { value: shortText(text), type, size: text.length };
    }
    case 'function':
      return { value: functionName(description), type };
    case 'object': {
      if (subtype === 'null') return { value: 'null', type: 'null' };
      const text = value.preview ? lineOf(value.preview) : lineOf(bare(value));
      const size = sizeIn(description);
      const known = subtype && ['array', 'typedarray', 'map', 'set'].includes(subtype);
      return {
        value: text,
        type: value.className ?? 'Object',
        ...(known && size !== undefined ? { size } : {}),
      };
    }
    default:
      return { value: value.unserializableValue ?? value.description ?? String(value.value), type };
  }
}
const bare = (value: Remote): Preview => ({
  type: value.type,
  subtype: value.subtype,
  description: value.description,
  overflow: true,
  properties: [],
});

/** Whether there's something to open. */
export const hasInside = (value: Remote): boolean =>
  value.objectId !== undefined &&
  (value.type === 'object' || value.type === 'function') &&
  value.subtype !== 'null';

/** The same value again, to hand back to the program. */
export function asArgument(value: Remote): Protocol.CallArgument {
  if (value.objectId) return { objectId: value.objectId };
  if (value.unserializableValue) return { unserializableValue: value.unserializableValue };
  return value.type === 'undefined' ? {} : { value: value.value ?? null };
}

/** What went wrong while something was worked out, in the language's own words. */
export function problemOf(details: Protocol.ExceptionDetails): string {
  const thrown = details.exception;
  if (!thrown) return details.text;
  if (thrown.subtype === 'error') return messageOf(thrown.description ?? details.text);
  return wordsFor(thrown).value;
}
