/**
 * Makes the uninstaller on Linux without Wine.
 *
 * electron-builder builds a small helper program and runs it once so that it writes the uninstaller
 * to disk. That needs Wine with 32-bit parts, which many computers don't have. But the finished
 * uninstaller already sits inside the helper, so this reads it out instead of running anything.
 *
 * electron-builder thinks it's calling Wine: `scripts/dist-win.mjs` points it here.
 */
import path from 'node:path';
import { UninstallerReader } from 'app-builder-lib/out/targets/nsis/nsisUtil.js';

const [helper] = process.argv.slice(2);
if (!helper?.endsWith('.exe')) {
  console.error(`Only the uninstaller can be made without Wine, not: ${process.argv.slice(2).join(' ')}`);
  process.exit(1);
}
const target = path.join(path.dirname(helper), `${path.basename(helper, 'exe')}__uninstaller.exe`);
await UninstallerReader.exec(helper, target);
