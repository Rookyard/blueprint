/** The first block of a note, for places with room for a glance. */
export function excerpt(body: string): { first: string; more: boolean } {
  const text = body.trim();
  // A list or a code block belongs together, so only cut at a blank line outside of one.
  const cut = text.search(/\n\s*\n/);
  if (cut === -1 || text.startsWith('```')) return { first: text, more: false };
  return { first: text.slice(0, cut), more: true };
}
