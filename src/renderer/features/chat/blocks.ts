/**
 * Cuts Markdown into pieces that can be drawn on their own. While an agent writes, only the last
 * piece changes, so the rest never has to be read again.
 */
export function splitBlocks(text: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  const push = () => {
    if (current.some((l) => l.trim())) blocks.push(current.join('\n').replace(/^\n+|\n+$/g, ''));
    current = [];
  };
  const list = /^\s*([-*+]|\d+[.)])\s/;
  const lines = text.split('\n');
  for (const [index, line] of lines.entries()) {
    const mark = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (fence) {
      current.push(line);
      if (mark?.startsWith(fence) && line.trim() === mark) {
        fence = null;
        if (!list.test(current[0] ?? '')) push();
      }
      continue;
    }
    if (mark) {
      if (!/^\s/.test(line)) push();
      fence = mark;
      current.push(line);
      continue;
    }
    if (!line.trim()) {
      const next = lines.slice(index + 1).find((l) => l.trim()) ?? '';
      // A list may have empty lines in it, and its items may go on after them.
      const goesOn = list.test(current[0] ?? '') && (list.test(next) || /^\s{2,}\S/.test(next));
      if (goesOn) current.push(line);
      else push();
      continue;
    }
    current.push(line);
  }
  push();
  return blocks;
}

/** ```ts src/a.ts and ```12:20:src/a.ts both name a file. */
export function readFence(info: string): { language: string; path?: string; line?: number } {
  const [first = '', ...rest] = info.trim().split(/\s+/);
  const place = first.match(/^(\d+):\d+:(.+)$/);
  if (place) return { language: extension(place[2] ?? ''), path: place[2], line: Number(place[1]) };
  const named = rest.join(' ').match(/^(?:title=|file=)?"?([^"\s]+\.[a-z0-9]+)"?(?:#L?(\d+))?/i);
  if (first.includes('/') || (first.includes('.') && !named))
    return { language: extension(first), path: first };
  return { language: first.toLowerCase(), path: named?.[1], line: named?.[2] ? Number(named[2]) : undefined };
}
const extension = (path: string) => path.split('.').pop()?.toLowerCase() ?? '';

/**
 * The last piece while it's still being written: marks that opened and haven't closed yet are
 * closed or left out, so half a word in bold doesn't flicker as stars first.
 */
export function finishBlock(text: string): string {
  const fences = text.match(/^\s*(`{3,}|~{3,})/gm)?.length ?? 0;
  if (fences % 2 === 1) return text;
  let next = text
    // Half a link: keep its words. Half a picture or footnote: nothing yet.
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*$/, '$1')
    .replace(/\[([^\]\n]*)$/, '$1');
  const ticks = next.match(/`/g)?.length ?? 0;
  if (ticks % 2 === 1) return next.endsWith('`') ? next.slice(0, -1) : `${next}\``;
  next = next.replace(/(^|\s)[*_]{1,3}$/, '$1');
  const plain = next.replace(/`[^`]*`/g, '');
  if ((plain.match(/\*\*/g)?.length ?? 0) % 2 === 1) {
    next = next.endsWith('*') && !next.endsWith('**') ? `${next}*` : `${next.trimEnd()}**`;
  }
  return next;
}
