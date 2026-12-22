/** Cuts what a program prints into lines. A prompt has no line break at its end, so it doesn't wait for one. */
const LONGEST_LINE = 20_000;
const PATIENCE = 80;

export interface LineCutter {
  add(text: string): void;
  /** Hands over what's left. */
  flush(): void;
}
export function cutLines(take: (line: string) => void): LineCutter {
  let rest = '';
  let timer: NodeJS.Timeout | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    const last = rest;
    rest = '';
    if (last) take(last);
  };
  return {
    flush,
    add: (text) => {
      clearTimeout(timer);
      timer = undefined;
      const lines = (rest + text).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        const whole = line.endsWith('\r') ? line.slice(0, -1) : line;
        for (let at = 0; at === 0 || at < whole.length; at += LONGEST_LINE)
          take(whole.slice(at, at + LONGEST_LINE));
      }
      if (rest.length > LONGEST_LINE) flush();
      else if (rest) timer = setTimeout(flush, PATIENCE);
    },
  };
}
