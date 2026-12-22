/**
 * How the Windows installer is made: `npm run dist:win`.
 * The name, id and maker come from `src/shared/product.ts`.
 */
import { existsSync } from 'node:fs';
import type { Configuration } from 'electron-builder';
import { listInstalledFiles } from './packaging/after-pack';
import { shippedPackages } from './packaging/shipped';
import { PRODUCT } from './src/shared/product';

const drawnIcon = 'resources/icons/icon.ico';
/** Until the real icon is drawn, `scripts/stand-in-icon.mjs` makes one. */
const icon = existsSync(drawnIcon) ? drawnIcon : 'out/stand-in/icon.ico';

const config: Configuration = {
  appId: PRODUCT.appId,
  productName: PRODUCT.name,
  copyright: `Copyright © 2026 ${PRODUCT.maker}`,
  directories: { output: 'release', buildResources: 'packaging' },
  // biome-ignore-start lint/suspicious/noTemplateCurlyInString: electron-builder fills these in
  artifactName: `${PRODUCT.name}-\${version}-\${arch}.\${ext}`,

  // Packages are bundled into out/ or listed in packaging/shipped.ts, so nothing is installed or rebuilt here.
  beforeBuild: async () => false,
  nodeGypRebuild: false,
  files: [
    'package.json',
    'out/main/**',
    'out/preload/**',
    'out/renderer/**',
    '!**/*.map',
    ...shippedPackages.map(({ name, files }) => ({
      from: `node_modules/${name}`,
      to: `node_modules/${name}`,
      filter: files,
    })),
  ],
  afterPack: listInstalledFiles,
  asar: true,
  asarUnpack: shippedPackages.filter((p) => p.unpack).map((p) => `node_modules/${p.name}/**`),
  extraResources: [
    { from: 'resources/sample', to: 'sample' },
    { from: 'resources/THIRD-PARTY-NOTICES.txt', to: 'THIRD-PARTY-NOTICES.txt' },
  ],
  // The interface is in English. Chromium's own menus and messages stay in English too.
  electronLanguages: ['en-US'],

  // See "Locks" in docs/ARCHITECTURE.md for what each of these does and why.
  electronFuses: {
    runAsNode: true,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false,
  },

  win: {
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'zip', arch: ['x64'] },
    ],
    icon,
    // No certificate yet, so Windows shows "unknown publisher" the first time. Said in the README.
    signExecutable: false,
    requestedExecutionLevel: 'asInvoker',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: PRODUCT.name,
    uninstallDisplayName: PRODUCT.name,
    runAfterFinish: true,
    removeDefaultUninstallWelcomePage: true,
    include: 'packaging/installer.nsh',
    artifactName: `${PRODUCT.name}-Setup-\${version}-\${arch}.\${ext}`,
    differentialPackage: false,
    packElevateHelper: false,
  },
  // biome-ignore-end lint/suspicious/noTemplateCurlyInString: electron-builder fills these in
  // On Linux the uninstaller is written by running a 32-bit program, which this Wine can do.
  toolsets: { wine: '1.0.1', nsis: '1.2.1' },
  publish: null,
};
export default config;
