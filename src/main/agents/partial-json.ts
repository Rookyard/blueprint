/** Reads JSON that is still being written, so a file can be shown while an agent types it. */

export interface PartialText {
  text: string;
  /** The closing quote has arrived. */
  whole: boolean;
}

/** The text fields at the top level of an object, as far as they've come. Never throws. */
export function readPartialTexts(json: string): Record<string, PartialText> {
  const found: Record<string, PartialText> = {};
  let at = json.indexOf('{') + 1;
  if (at === 0) return found;
  const skip = () => {
    while (at < json.length && /[\s,:]/.test(json[at] as string)) at++;
  };
  for (;;) {
    skip();
    if (json[at] !== '"') return found;
    const key = readText();
    if (!key.whole) return found;
    skip();
    if (at >= json.length) return found;
    if (json[at] === '"') found[key.text] = readText();
    else if (!skipValue()) return found;
  }

  function readText(): PartialText {
    at++;
    let text = '';
    while (at < json.length) {
      const char = json[at] as string;
      if (char === '"') {
        at++;
        return { text, whole: true };
      }
      if (char !== '\\') {
        text += char;
        at++;
        continue;
      }
      const next = json[at + 1];
      // An escape that's cut in half waits for the rest.
      if (next === undefined) break;
      if (next === 'u') {
        const code = json.slice(at + 2, at + 6);
        if (code.length < 4) break;
        text += String.fromCharCode(Number.parseInt(code, 16) || 0xfffd);
        at += 6;
      } else {
        text += { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[next] ?? next;
        at += 2;
      }
    }
    at = json.length;
    // Half of a two-part character would show as a broken one.
    return { text: /[\ud800-\udbff]$/.test(text) ? text.slice(0, -1) : text, whole: false };
  }
  /** Numbers, true, lists and objects. False when it isn't over yet. */
  function skipValue(): boolean {
    let depth = 0;
    while (at < json.length) {
      const char = json[at] as string;
      if (char === '"') {
        if (!readText().whole) return false;
        if (depth === 0) return true;
        continue;
      }
      if (char === '{' || char === '[') depth++;
      else if (char === '}' || char === ']') {
        if (depth === 0) return false;
        depth--;
        if (depth === 0) {
          at++;
          return true;
        }
      } else if (char === ',' && depth === 0) return true;
      at++;
    }
    return false;
  }
}
