/// <reference types="vite/types/importMeta.d.ts" />
/** Files that are built into the program as text, so nothing extra has to be packaged. */
declare module '*.wasm?packed' {
  /** Made small with gzip and written as base64, see `packaging/packed.ts`. */
  const file: string;
  export default file;
}
