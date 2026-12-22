/**
 * Pictures of the app, taken in the same browser engine the app ships with.
 *
 *   node scripts/look.mjs --at home --theme night --size 1440x900 --out shots/home.png
 *   node scripts/look.mjs --script my-steps.mjs        (exports default async ({ page, shot, open }) => {})
 *
 * --at opening|setup|home|workspace   --theme <id|auto>   --name Sam   --motion calm   --agent practice
 * --tour          with the walkthrough that starts when a first project opens. Left out otherwise
 * --wait 800      milliseconds before the picture
 * --desktop       the real desktop app (run `npm run build` first) instead of the browser preview
 * --agents <dir>  with --desktop: the only folder where coding agents are looked for. Without it none are
 *                 found, so a picture never starts a real one or asks about anyone's sign-in
 * --gpu           draw WebGL in software, to see what computers with a graphics card see
 *
 * It starts its own preview server on a free port, so many people can use it at once.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { _electron } from 'playwright';

const { values } = parseArgs({
  options: {
    at: { type: 'string', default: 'home' },
    theme: { type: 'string', default: 'day' },
    name: { type: 'string', default: 'Sam' },
    motion: { type: 'string', default: 'full' },
    agent: { type: 'string', default: '' },
    size: { type: 'string', default: '1440x900' },
    wait: { type: 'string', default: '900' },
    out: { type: 'string', default: 'shots/look.png' },
    script: { type: 'string' },
    desktop: { type: 'boolean', default: false },
    agents: { type: 'string' },
    gpu: { type: 'boolean', default: false },
    tour: { type: 'boolean', default: false },
  },
});

if (process.platform === 'linux' && !process.env.DISPLAY) {
  // Needs a screen to draw on: run again under a virtual one.
  const again = spawn(
    'xvfb-run',
    ['-a', '-s', '-screen 0 2600x1700x24', process.execPath, ...process.argv.slice(1)],
    {
      stdio: 'inherit',
    },
  );
  again.on('exit', (code) => process.exit(code ?? 1));
} else {
  await main();
}

async function main() {
  const root = path.resolve(import.meta.dirname, '..');
  const [width, height] = values.size.split('x').map(Number);
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'blueprint-look-'));
  let server = null;
  let base = '';
  if (!values.desktop) {
    const port = await freePort();
    base = `http://127.0.0.1:${port}/`;
    server = spawn(
      path.join(root, 'node_modules/.bin/vite'),
      ['--config', 'vite.web.config.ts', '--port', String(port), '--host', '127.0.0.1'],
      { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, PORT: String(port) } },
    );
    await new Promise((resolve, reject) => {
      server.stdout.on('data', (d) => String(d).includes('ready in') && resolve());
      server.on('exit', () => reject(new Error('The preview server stopped.')));
    });
  }
  let electron = null;
  if (values.desktop && !values.tour) {
    await mkdir(path.join(temporary, 'data'), { recursive: true });
    await writeFile(path.join(temporary, 'data/settings.json'), '{"walkthrough":{"state":"done"}}');
  }
  try {
    electron = await _electron.launch({
      executablePath: path.join(
        root,
        'node_modules/electron/dist',
        process.platform === 'win32' ? 'electron.exe' : 'electron',
      ),
      args: [
        '--no-sandbox',
        '--force-color-profile=srgb',
        ...(values.gpu
          ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
          : []),
        values.desktop ? root : path.join(root, 'scripts/look-window.cjs'),
      ],
      env: {
        ...process.env,
        ...(values.desktop && process.platform !== 'win32'
          ? { PATH: programFolders(values.agents), HOME: temporary }
          : {}),
        NODE_OPTIONS: '',
        LOOK_WIDTH: String(width),
        LOOK_HEIGHT: String(height),
        BLUEPRINT_DATA: path.join(temporary, 'data'),
        BLUEPRINT_DOCUMENTS: path.join(temporary, 'documents'),
      },
    });
    const page = await electron.firstWindow();
    page.on('pageerror', (error) => console.error('PAGE ERROR', error.message));
    page.on(
      'console',
      (m) => ['error', 'warning'].includes(m.type()) && console.error(`PAGE ${m.type()}`, m.text()),
    );
    if (values.desktop) await page.setViewportSize({ width, height });
    const shot = async (file, options = {}) => {
      const out = path.resolve(file);
      await mkdir(path.dirname(out), { recursive: true });
      await page.screenshot({ path: out, ...options });
      console.log(out);
    };
    const open = async (query = {}) => {
      if (values.desktop) return;
      const all = {
        at: values.at,
        theme: values.theme,
        name: values.name,
        motion: values.motion,
        agent: values.agent,
        ...(values.tour && { tour: 'on' }),
        ...query,
      };
      await page.goto(`${base}?${new URLSearchParams(all)}`);
      await page.evaluate(() => document.fonts.ready);
    };
    await open();
    if (values.script) {
      const steps = await import(pathToFileURL(path.resolve(values.script)));
      await steps.default({ page, shot, open, electron });
    } else {
      await page.waitForTimeout(Number(values.wait));
      await shot(values.out);
    }
  } finally {
    await electron?.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server?.kill();
  }
}

/** The usual folders, without those that hold a real coding agent. */
function programFolders(own) {
  const agents = ['claude', 'codex', 'gemini', 'copilot', 'agy', 'grok', 'opencode', 'goose'];
  const others = (process.env.PATH ?? '')
    .split(path.delimiter)
    .filter((folder) => !agents.some((name) => existsSync(path.join(folder, name))));
  return [...(own ? [path.resolve(own)] : []), ...others].join(path.delimiter);
}

function freePort() {
  return new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}
