/// <reference types="vite/types/importMeta.d.ts" />
/** Files that are built into the program as text, so nothing extra has to be packaged. */
declare module '*.wasm?url&inline' {
  /** `data:application/wasm;base64,...` */
  const address: string;
  export default address;
}
