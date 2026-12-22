/**
 * Everything the app uses is built into `out/`, apart from these packages, which are copied into the
 * installed app as they are. They hold programs, WebAssembly or type files that must stay real files.
 * Read by `electron.vite.config.ts` (don't bundle them), `electron-builder.config.ts` (do ship them)
 * and `scripts/notices.mjs` (credit them).
 */
export interface ShippedPackage {
  name: string;
  /** Only these files go in. Everything else in the package stays out. */
  files: string[];
  /** Holds real programs, so it can't live inside the app's archive. */
  unpack?: boolean;
}

/** electron-builder makes one system's packages at a time, and says which one it was started for. */
export const forMac = process.argv.includes('--mac');

export const shippedPackages: ShippedPackage[] = [
  {
    name: 'node-pty',
    unpack: true,
    files: [
      'package.json',
      'LICENSE',
      'lib/**/*.js',
      '!lib/**/*.test.js',
      // The terminal parts for the computer this build is for. No debug symbols.
      `prebuilds/${forMac ? 'darwin' : 'win32'}-\${arch}/**`,
      '!**/*.pdb',
    ],
  },
  {
    name: 'typescript-api',
    files: ['package.json', 'LICENSE.txt', 'ThirdPartyNoticeText.txt', 'lib/typescript.js', 'lib/lib*.d.ts'],
  },
  {
    name: 'web-tree-sitter',
    files: ['package.json', 'LICENSE', 'web-tree-sitter.js', 'web-tree-sitter.cjs', 'web-tree-sitter.wasm'],
  },
  { name: 'tree-sitter-python', files: ['package.json', 'LICENSE', 'tree-sitter-python.wasm'] },
];
