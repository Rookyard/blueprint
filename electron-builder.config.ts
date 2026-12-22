/**
 * How the Windows installer and the Mac app are made: `npm run dist:win` and `npm run dist:mac`.
 * The name, id and maker come from `src/shared/product.ts`.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { Configuration } from 'electron-builder';
import own from './package.json' with { type: 'json' };
import { afterPack } from './packaging/after-pack';
import { drawInstallerArt } from './packaging/installer-art';
import { forMac, shippedPackages } from './packaging/shipped';
import { PRODUCT } from './src/shared/product';

/** A Mac app only carries its maker's name when these say where the certificate is. See docs/MAC.md. */
const signed = Boolean(process.env.CSC_LINK || process.env.CSC_NAME);
/** What macOS shows when it asks the person whether something may look into one of these. */
const inProjects = `${PRODUCT.name} opens, saves and watches the projects you keep here.`;
const fromTerminal = (what: string) =>
  `A program you started in ${PRODUCT.name}, such as one in the terminal, wants to ${what}.`;
/** What the app says about this version after an update. See docs/RELEASING.md. */
const notes = `docs/releases/${own.version}.md`;
/** The update test packages the same code as a newer version. */
const pretendVersion = process.env.BLUEPRINT_VERSION;

const config: Configuration = {
  appId: PRODUCT.appId,
  productName: PRODUCT.name,
  copyright: `Copyright © 2026 ${PRODUCT.maker}`,
  ...(pretendVersion ? { extraMetadata: { version: pretendVersion } } : {}),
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
  afterPack,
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
    // The window keeps no cookies. On a Mac this would ask for the keychain at every start of a new version
    // that doesn't carry its maker's name.
    enableCookieEncryption: !forMac || signed,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false,
  },

  win: {
    target: ['nsis', 'zip'],
    icon: 'resources/icons/icon.ico',
    // The zip, that is. A Mac's zip lies beside it in a release and needs another name.
    artifactName: `${PRODUCT.name}-Portable-\${version}-\${arch}.\${ext}`,
    // No certificate yet, so Windows shows "unknown publisher" the first time. Said in the README.
    signExecutable: Boolean(process.env.WIN_CSC_LINK),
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
    installerSidebar: drawInstallerArt('out/packaging/sidebar.bmp'),
    include: 'packaging/installer.nsh',
    artifactName: `${PRODUCT.name}-Setup-\${version}-\${arch}.\${ext}`,
    // With it, new versions would be smaller downloads. Three places have to change together then: this one,
    // `windowsKind` in src/main/updates/updater.ts and `customInstall` in packaging/installer.nsh.
    differentialPackage: false,
    packElevateHelper: false,
  },
  // biome-ignore-end lint/suspicious/noTemplateCurlyInString: electron-builder fills these in
  mac: {
    target: ['dmg', 'zip'],
    icon: 'resources/icons/icon.icns',
    category: 'public.app-category.developer-tools',
    // In one release with the Windows files, so the name says which is which.
    artifactName: `${PRODUCT.name}-\${version}-mac-\${arch}.\${ext}`,
    // Macs with Apple's own chips start nothing without a signature. `-` is one without a name.
    identity: signed ? undefined : '-',
    // Checks that all parts have one maker, which parts without a name can't pass.
    hardenedRuntime: signed,
    timestamp: signed ? undefined : 'none',
    entitlements: 'packaging/mac.entitlements.plist',
    entitlementsInherit: 'packaging/mac.entitlements.plist',
    // Happens by itself once there's a certificate and an APPLE_API_KEY.
    notarize: signed,
    extendInfo: {
      NSDocumentsFolderUsageDescription: inProjects,
      NSDesktopFolderUsageDescription: inProjects,
      NSDownloadsFolderUsageDescription: inProjects,
      NSRemovableVolumesUsageDescription: inProjects,
      NSNetworkVolumesUsageDescription: inProjects,
      // macOS asks these on behalf of the programs that run inside an app.
      NSLocalNetworkUsageDescription: fromTerminal('find or reach devices on your network'),
      NSAppleEventsUsageDescription: fromTerminal('control another app'),
      NSMicrophoneUsageDescription: fromTerminal('use the microphone'),
      NSCameraUsageDescription: fromTerminal('use the camera'),
      NSBluetoothAlwaysUsageDescription: fromTerminal('use Bluetooth'),
      NSBluetoothPeripheralUsageDescription: fromTerminal('use Bluetooth'),
      NSAudioCaptureUsageDescription: fromTerminal('record sound'),
      // Folders can be dropped on the icon in the Dock.
      CFBundleDocumentTypes: [
        {
          CFBundleTypeName: 'Folder',
          CFBundleTypeRole: 'Editor',
          LSHandlerRank: 'Alternate',
          LSItemContentTypes: ['public.folder'],
        },
      ],
    },
  },
  dmg: {
    title: `${PRODUCT.name} \${version}`,
    iconSize: 104,
    window: { width: 560, height: 360 },
    contents: [
      { x: 150, y: 160, type: 'file' },
      { x: 410, y: 160, type: 'link', path: '/Applications' },
    ],
  },
  toolsets: { nsis: '1.2.1' },
  // Where the app looks for new versions, written to `app-update.yml` in the app and to `latest.yml`
  // beside the installers. No key goes in, and nothing is sent from here: release.yml does that.
  publish: {
    provider: 'github',
    owner: PRODUCT.maker,
    repo: PRODUCT.repository.split('/').at(-1),
    releaseType: 'draft',
  },
  releaseInfo: existsSync(notes) ? { releaseNotes: readFileSync(notes, 'utf8') } : undefined,
};
export default config;
