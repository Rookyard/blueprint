/**
 * A link can say one address and lead to another. When its words look like an address and the real one
 * is somewhere else, this gives the real one, to show beside it. Null when there's nothing to say.
 */
export function realPlace(href: string, words: string): string | null {
  const said = /^(?:https?:\/\/)?((?:[\w-]+\.)+(?:[a-z]{2,12}|[A-Z]{2,12}))(?::\d+)?(?:[/?#].*)?$/u.exec(
    words.trim(),
  )?.[1];
  if (!said) return null;
  try {
    const { host, hostname } = new URL(href);
    const plain = (name: string) => name.toLowerCase().replace(/^www\./, '');
    return plain(hostname) === plain(said) ? null : host;
  } catch {
    return null;
  }
}

/** The words of a link, also when some of them are bold or look like code. */
export function wordsOf(children: unknown): string {
  if (typeof children === 'string') return children;
  if (Array.isArray(children)) return children.map(wordsOf).join('');
  const inside = (children as { props?: { children?: unknown } } | null | undefined)?.props?.children;
  return inside === undefined ? '' : wordsOf(inside);
}
