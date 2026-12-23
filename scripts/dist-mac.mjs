/**
 * Makes the Mac app: a disk image and a zip for each kind of chip, in release/.
 *
 *   npm run dist:mac                 both, for Apple silicon and Intel
 *   npm run dist:mac -- --arm64      only for Apple silicon, or --x64 only for Intel
 *   npm run dist:mac -- --folder     only the app itself, quicker while working on it
 *   npm run dist:mac -- --quick      less squeezing: bigger files, faster
 *
 * Only a Mac can sign an app and make a disk image. Anywhere else this makes an unsigned zip, good for
 * checking what's inside and nothing more: Macs with Apple's own chips refuse to start it.
 * docs/MAC.md says how to sign with a certificate, which only takes environment variables.
 */
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    arm64: { type: 'boolean', default: false },
    x64: { type: 'boolean', default: false },
    folder: { type: 'boolean', default: false },
    quick: { type: 'boolean', default: false },
  },
});
const root = path.resolve(import.meta.dirname, '..');
const onMac = process.platform === 'darwin';
const chips = ['arm64', 'x64'].filter((chip) => values[chip] || values.arm64 === values.x64);

// Nothing is sent from here, so electron-builder never sees a key that could.
delete process.env.GH_TOKEN;
delete process.env.GITHUB_TOKEN;
// First, because the app shows these in its settings.
run('scripts/notices.mjs');
run('node_modules/electron-vite/bin/electron-vite.js', 'build');
rmSync(path.join(root, 'release'), { recursive: true, force: true });
run(
  'node_modules/electron-builder/cli.js',
  ...['--mac', ...(onMac ? ['dmg', 'zip'] : ['zip']), ...chips.map((chip) => `--${chip}`)],
  ...['--config', 'electron-builder.config.ts', '--publish', 'never'],
  ...(values.folder ? ['--dir'] : []),
  ...(values.quick ? ['-c.compression=store'] : []),
);
for (const chip of chips) run('scripts/check-package.mjs', chip, 'mac');
if (!onMac) console.log("\nNot signed, because this isn't a Mac. It's only good for looking inside.");

function run(script, ...args) {
  const { status } = spawnSync(process.execPath, [path.join(root, script), ...args], {
    cwd: root,
    stdio: 'inherit',
  });
  if (status !== 0) process.exit(status ?? 1);
}
