/** Runs when the app's folder is complete, before the installer is made around it. */
import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type AfterPackContext, Arch } from 'electron-builder';

export async function afterPack(context: AfterPackContext) {
  if (context.packager.platform.nodeName === 'darwin') await letTerminalStart(context);
  else await listInstalledFiles(context);
}

/**
 * On a Mac, node-pty starts shells through a small program of its own, and its package holds that without
 * permission to run. It has to happen before signing, which comes next.
 */
async function letTerminalStart({ appOutDir, arch, packager }: AfterPackContext) {
  const pty = 'Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds';
  const helper = path.join(
    `${packager.appInfo.productFilename}.app`,
    pty,
    `darwin-${Arch[arch]}`,
    'spawn-helper',
  );
  await chmod(path.join(appOutDir, helper), 0o755);
}

/** Tells the uninstaller exactly what belongs to us, so it never removes anything else. */
async function listInstalledFiles({ appOutDir, packager }: AfterPackContext) {
  const items = await readdir(appOutDir, { withFileTypes: true });
  const lines = items
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((item) =>
      item.isDirectory() ? `  RMDir /r "$INSTDIR\\${item.name}"` : `  Delete "$INSTDIR\\${item.name}"`,
    );
  const folder = path.join(packager.projectDir, 'out/packaging');
  await mkdir(folder, { recursive: true });
  await writeFile(
    path.join(folder, 'installed.nsh'),
    ['; Written by packaging/after-pack.ts', '!macro removeInstalledFiles', ...lines, '!macroend', ''].join(
      '\r\n',
    ),
  );
}
