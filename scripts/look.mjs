/**
 * Pictures of the app, taken in the same browser engine the app ships with.
 *
 *   node scripts/look.mjs --at home --theme night --size 1440x900 --out shots/home.png
 *   node scripts/look.mjs --script my-steps.mjs        (exports default async ({ page, shot, open }) => {})
 *
 * --at opening|first|setup|home|workspace   --theme <id|auto>   --name Sam   --motion calm   --agent practice
 * --programs some|apps   coding agents to pretend are here, or only their desktop apps
 * --tour          with the walkthrough that starts when a first project opens. Left out otherwise
 * --wait 800      milliseconds before the picture
 * --system mac    as if it's on a Mac: its words, keys and layout, with traffic lights drawn in the picture.
 *                 A script gets `lights(false)` to take them away, as in full screen
 * --desktop       the real desktop app (run `npm run build` first) instead of the browser preview
 * --agents <dir>  with --desktop: the only folder where coding agents are looked for. Without it none are
 *                 found, so a picture never starts a real one or asks about anyone's sign-in
 * --project <dir> with --desktop: opens this folder, past the setup, in the theme and with the name given
 * --sharp 2       that many dots for each pixel, as on a screen with small ones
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
    programs: { type: 'string', default: '' },
    size: { type: 'string', default: '1440x900' },
    wait: { type: 'string', default: '900' },
    out: { type: 'string', default: 'shots/look.png' },
    script: { type: 'string' },
    desktop: { type: 'boolean', default: false },
    agents: { type: 'string' },
    project: { type: 'string' },
    sharp: { type: 'string', default: '1' },
    gpu: { type: 'boolean', default: false },
    tour: { type: 'boolean', default: false },
    system: { type: 'string', default: 'windows' },
  },
});

/** What Electron says on a Mac. The browser engine freezes the version in it. */
const MAC = {
  platform: 'MacIntel',
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
};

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
  const mac = values.system === 'mac';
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
  if (values.desktop) {
    // With settings there, it isn't the very first start, which would take over the whole screen.
    const settings = {
      ...(!values.tour && { walkthrough: { state: 'done' } }),
      ...(values.project && {
        name: values.name,
        setupDone: true,
        appearance: { theme: values.theme, motion: values.motion === 'calm' ? 'calm' : 'system' },
      }),
    };
    await mkdir(path.join(temporary, 'data/data'), { recursive: true });
    await writeFile(path.join(temporary, 'data/data/settings.json'), JSON.stringify(settings));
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
        `--force-device-scale-factor=${Number(values.sharp) || 1}`,
        // Scrollbars that lie over the page, as a Mac has them.
        ...(mac ? ['--enable-features=OverlayScrollbar'] : []),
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
        BLUEPRINT_SYSTEM: mac ? 'mac' : 'windows',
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
    let lights = async () => {};
    if (mac) {
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setUserAgentOverride', MAC);
      await page.addInitScript(drawLights);
      lights = (on) => page.evaluate((on) => document.documentElement.toggleAttribute('data-lights', on), on);
      if (values.desktop) await page.reload();
    }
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
        programs: values.programs,
        ...(values.tour && { tour: 'on' }),
        ...query,
      };
      await page.goto(`${base}?${new URLSearchParams(all)}`);
      await page.evaluate(() => document.fonts.ready);
    };
    await open();
    if (values.desktop && values.project) await openFolder(electron, page, path.resolve(values.project));
    if (values.script) {
      const steps = await import(pathToFileURL(path.resolve(values.script)));
      await steps.default({ page, shot, open, electron, lights });
    } else {
      await page.waitForTimeout(Number(values.wait));
      await shot(values.out);
    }
  } finally {
    await electron?.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server?.kill();
  }
}

/** Answers the system's folder picker with this folder. */
async function openFolder(electron, page, folder) {
  await electron.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, folder);
  // The opening leaves with any key.
  const button = page.getByRole('button', { name: 'Open a project' });
  for (let i = 0; i < 10 && !(await button.count()); i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
  }
  await button.first().click();
  await page.getByRole('navigation', { name: 'Views' }).waitFor();
  await page.waitForTimeout(2500);
}

/** Runs in the page: room for a Mac's three buttons, and the buttons themselves for the picture. */
function drawLights() {
  const draw = () => {
    const root = document.documentElement;
    root.setAttribute('data-lights', '');
    const style = document.createElement('style');
    style.textContent = `
      :root { --buttons-left: 0px; --buttons-right: 0px; }
      :root[data-lights] { --buttons-left: 78px; }
      .look-lights { position: fixed; z-index: 99999; top: 14px; left: 20px; display: none; gap: 8px; pointer-events: none; }
      :root[data-lights] .look-lights { display: flex; }
      .look-lights i { width: 12px; height: 12px; border-radius: 50%; }`;
    const box = document.createElement('div');
    box.className = 'look-lights';
    box.setAttribute('aria-hidden', 'true');
    for (const color of ['#ff5f57', '#febc2e', '#28c840']) {
      const light = document.createElement('i');
      light.style.background = color;
      box.append(light);
    }
    document.head.append(style);
    root.append(box);
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', draw);
  else draw();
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
