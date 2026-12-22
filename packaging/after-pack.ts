/** Runs when the app's folder is complete, before the installer is made around it. */
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AfterPackContext } from 'electron-builder';

/** Tells the uninstaller exactly what belongs to us, so it never removes anything else. */
export async function listInstalledFiles({ appOutDir, packager }: AfterPackContext) {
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
