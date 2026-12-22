/**
 * The big files the readers need: type libraries for TypeScript, and the Python grammar. They're
 * built into their own chunks, so the packaged app, the browser preview and the tests all find
 * them the same way and nothing extra has to be shipped. Whoever needs other files swaps `assets`.
 */
export interface AnalysisAssets {
  /** `lib.dom.d.ts` and friends, by file name. */
  typeLibraries(): Promise<Map<string, string>>;
  /** The parser engine and the Python grammar, as WebAssembly. */
  python(): Promise<{ engine: Uint8Array; grammar: Uint8Array }>;
}

const fromDataUrl = (url: string): Uint8Array => {
  const raw = atob(url.slice(url.indexOf(',') + 1));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
};

export const builtInAssets: AnalysisAssets = {
  async typeLibraries() {
    return (await import('./data/libraries')).libraries;
  },
  async python() {
    const { engine, grammar } = await import('./data/python');
    return { engine: fromDataUrl(engine), grammar: fromDataUrl(grammar) };
  },
};
