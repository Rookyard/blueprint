import type { LanguageId } from '../../shared';
import { grammarFor } from './readers';

/**
 * The big files the readers need: type libraries for TypeScript, and grammars for other languages.
 * They're built into their own chunks, the grammars packed, so the packaged app, the browser preview and the tests all find
 * them the same way and nothing extra has to be shipped. Whoever needs other files swaps `assets`.
 */
export interface AnalysisAssets {
  /** `lib.dom.d.ts` and friends, by file name. */
  typeLibraries(): Promise<Map<string, string>>;
  /** What runs the grammars, as WebAssembly. */
  engine(): Promise<Uint8Array>;
  grammar(language: LanguageId): Promise<Uint8Array>;
}

/** The other way round of `packaging/packed.ts`. */
const unpacked = async (text: string): Promise<Uint8Array> => {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const gzip = new DecompressionStream('gzip');
  const writer = gzip.writable.getWriter();
  // Whatever goes wrong here goes wrong where it's read, too.
  Promise.all([writer.write(bytes), writer.close()]).catch(() => {});
  const pieces: Uint8Array[] = [];
  const reader = gzip.readable.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) pieces.push(next.value);
  const whole = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.length;
  }
  return whole;
};

export const builtInAssets: AnalysisAssets = {
  async typeLibraries() {
    return (await import('./data/libraries')).libraries;
  },
  async engine() {
    return unpacked((await import('./data/engine')).engine);
  },
  async grammar(language) {
    const load = grammarFor(language);
    if (!load) throw new Error(`There is no grammar for ${language}.`);
    return unpacked((await load()).grammar);
  },
};
