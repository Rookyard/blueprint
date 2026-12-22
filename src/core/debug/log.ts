/** `Brewed {tea.name} for {seconds} seconds` in its pieces. `{{` and `}}` are plain braces. */
export type LogPart = { kind: 'text' | 'code'; text: string };

export function splitLog(log: string): LogPart[] {
  const parts: LogPart[] = [];
  let text = '';
  const flush = () => {
    if (text) parts.push({ kind: 'text', text });
    text = '';
  };
  for (let i = 0; i < log.length; i++) {
    const char = log[i] as string;
    if ((char === '{' || char === '}') && log[i + 1] === char) {
      text += char;
      i++;
    } else if (char === '{') {
      const end = closing(log, i);
      const code = end === -1 ? '' : log.slice(i + 1, end).trim();
      if (!code) {
        text += char;
        continue;
      }
      flush();
      parts.push({ kind: 'code', text: code });
      i = end;
    } else text += char;
  }
  flush();
  return parts;
}

/** The brace that ends the one at `start`. Braces inside the code and in its texts don't count. */
function closing(log: string, start: number): number {
  let depth = 0;
  let quote = '';
  for (let i = start; i < log.length; i++) {
    const char = log[i] as string;
    if (quote) {
      if (char === '\\') i++;
      else if (char === quote) quote = '';
    } else if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return i;
  }
  return -1;
}
