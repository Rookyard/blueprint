import type { TreeLanguage } from './tree';

/**
 * The big files the readers need: type libraries for TypeScript, and grammars for Python and Go. They're
 * built into their own chunks, so the packaged app, the browser preview and the tests all find
 * them the same way and nothing extra has to be shipped. Whoever needs other files swaps `assets`.
 */
export interface AnalysisAssets {
  /** `lib.dom.d.ts` and friends, by file name. */
  typeLibraries(): Promise<Map<string, string>>;
  /** What runs the grammars, as WebAssembly. */
  engine(): Promise<Uint8Array>;
  grammar(language: TreeLanguage): Promise<Uint8Array>;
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
  async engine() {
    return fromDataUrl((await import('./data/engine')).engine);
  },
  async grammar(language) {
    const { grammar } = await (language === 'go' ? import('./data/go') : import('./data/python'));
    return fromDataUrl(grammar);
  },
};
