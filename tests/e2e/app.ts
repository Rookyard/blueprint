/** Starts the app with a fresh, empty home of its own, and talks to its window. */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { type Browser, chromium, type Page } from '@playwright/test';

const root = path.resolve(import.meta.dirname, '../..');
/** The installed app, or the one just built. */
const installed = process.env.BLUEPRINT_EXE;
const windows = process.platform === 'win32';
/** Where the one from `node_modules` starts, for the app from `out/`. */
const ELECTRON =
  { win32: 'electron.exe', darwin: 'Electron.app/Contents/MacOS/Electron' }[process.platform as string] ??
  'electron';

/**
 * Agents that are really installed here stay out of every story: the app looks for them on its own,
 * and would ask them whether they're signed in.
 */
const AGENTS = ['claude', 'codex', 'gemini', 'copilot', 'agy', 'grok', 'opencode', 'goose'];
const holdsAgent = (folder: string) =>
  AGENTS.some((name) => ['', '.exe', '.cmd'].some((end) => existsSync(path.join(folder, name + end))));
const programFolders = (home: Home) =>
  [
    path.join(home.folder, 'bin'),
    ...(process.env.PATH ?? '').split(path.delimiter).filter((folder) => !holdsAgent(folder)),
  ].join(path.delimiter);

/** This computer without its agents. A login shell puts together a PATH of its own: see `makeHome`. */
const quietComputer = (home: Home): NodeJS.ProcessEnv => ({
  ...process.env,
  ...(windows ? {} : { PATH: programFolders(home), HOME: home.folder }),
});

export interface Home {
  folder: string;
  data: string;
  documents: string;
}
export const settingsFile = (home: Home) => path.join(home.data, 'data/settings.json');
/**
 * Settings, projects and documents for one story. Nothing of the person's own is touched. The
 * walkthrough counts as seen, unless the story is about it. Someone was here before, so the film of the
 * very first start doesn't play, unless the home is `brandNew`.
 */
export async function makeHome({ walkthrough = false, brandNew = false } = {}): Promise<Home> {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'blueprint-e2e-'));
  const home = { folder, data: path.join(folder, 'data'), documents: path.join(folder, 'documents') };
  await mkdir(home.documents, { recursive: true });
  if (!brandNew) {
    await mkdir(path.dirname(settingsFile(home)), { recursive: true });
    await writeFile(settingsFile(home), walkthrough ? '{}' : '{"walkthrough":{"state":"done"}}');
  }
  if (!windows) {
    // Stories type `node` into the terminal, and its usual folder may be left out below.
    await mkdir(path.join(folder, 'bin'));
    await symlink(process.execPath, path.join(folder, 'bin/node'));
    for (const name of ['.profile', '.bash_profile', '.bashrc', '.zprofile', '.zshrc'])
      await writeFile(path.join(folder, name), `export PATH="${programFolders(home)}"\n`);
  }
  if (process.platform === 'darwin') {
    // macOS keeps keychains in the person's folder too. Without one it asks what to do, and waits.
    const chain = 'login.keychain-db';
    const steps = [
      `create-keychain -p mac ${chain}`,
      `default-keychain -s ${chain}`,
      `list-keychains -s ${chain}`,
    ];
    const all = [...steps, `set-keychain-settings ${chain}`, `unlock-keychain -p mac ${chain}`];
    await mkdir(path.join(folder, 'Library/Keychains'), { recursive: true });
    await mkdir(path.join(folder, 'Library/Preferences'), { recursive: true });
    for (const step of all) {
      const { status, stderr } = spawnSync('/usr/bin/security', step.split(' '), {
        env: { ...process.env, HOME: folder },
        encoding: 'utf8',
      });
      if (status !== 0) console.log(`security ${step}: ${stderr}`);
    }
  }
  return home;
}
export const dropHome = (home: Home) =>
  rm(home.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});

export class App {
  /** Everything that went wrong in the window. A story ends by checking that it's empty. */
  readonly problems: string[] = [];
  readonly closed: Promise<number | null>;
  private isClosed = false;

  private constructor(
    private process: ChildProcess,
    private browser: Browser,
    readonly page: Page,
    readonly home: Home,
  ) {
    this.closed = new Promise((resolve) => {
      if (process.exitCode !== null) resolve(process.exitCode);
      process.once('exit', (code) => resolve(code));
    }).then((code) => {
      this.isClosed = true;
      return code as number | null;
    });
    page.on('pageerror', (error) => this.problems.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') this.problems.push(message.text());
    });
  }

  /**
   * The installed app has the door for test tools locked (`--inspect` is switched off for good), so
   * this comes in through Chromium's own debugging port. It works the same way for both.
   */
  /**
   * Everyone gets a window of the same size, because the screens of hosted computers are small. With
   * `asItIs` it stays what the app made of the screen.
   */
  static async start(home: Home, env = quietComputer(home), { asItIs = false } = {}): Promise<App> {
    const port = await freePort();
    const program = installed ?? path.join(root, 'node_modules/electron/dist', ELECTRON);
    const child = spawn(
      program,
      [
        ...(installed ? [] : [root]),
        `--remote-debugging-port=${port}`,
        '--force-color-profile=srgb',
        // The computers these run on are often used as root, and Chromium's sandbox won't have that.
        ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      ],
      {
        env: {
          ...env,
          NODE_OPTIONS: '',
          BLUEPRINT_DATA: home.data,
          BLUEPRINT_DOCUMENTS: home.documents,
        },
        stdio: process.env.E2E_LOG ? 'inherit' : 'ignore',
      },
    );
    try {
      const browser = await connect(port, child);
      const page = await firstPage(browser);
      await page.waitForLoadState('domcontentloaded');
      if (!asItIs) await page.setViewportSize({ width: 1440, height: 900 });
      return new App(child, browser, page, home);
    } catch (error) {
      child.kill();
      throw error;
    }
  }

  /** The window over the whole screen that plays the film of the very first start. Null when there's none. */
  film(): Page | null {
    const pages = this.browser.contexts().flatMap((c) => c.pages());
    return pages.find((p) => isFilm(p) && !p.isClosed()) ?? null;
  }

  /** On a Mac, the window that comes after the first one was closed. */
  nextWindow(): Promise<Page> {
    return firstPage(this.browser);
  }

  /** Calls the desktop side directly, to set a story up or to check what really happened. */
  async call<T>(domain: string, method: string, ...args: unknown[]): Promise<T> {
    const reply = await this.page.evaluate(
      ([d, m, a]) =>
        (window as unknown as { bridge: { call(...x: unknown[]): Promise<Reply> } }).bridge.call(d, m, a),
      [domain, method, args] as const,
    );
    if (!reply.ok) throw new Error(`${domain}.${method}: ${reply.error.message}`);
    return reply.value as T;
  }

  /** What an accessibility checker finds wrong in these parts of the window. */
  async barriers(...parts: string[]): Promise<string[]> {
    // The usual way opens a second page, which a desktop app can't do.
    const checker = new AxeBuilder({ page: this.page }).setLegacyMode();
    for (const part of parts) checker.include(part);
    const { violations } = await checker.analyze();
    return violations.map((v) => `${v.help}: ${v.nodes.map((n) => n.html).join(' ')}`);
  }

  /** The close button of the window, or the nearest thing where there's no window manager. */
  async pressClose() {
    // `window.close()` in the page would skip the question, and nobody can press that.
    if (windows) spawnSync('taskkill', ['/pid', String(this.process.pid)]);
    else await this.call('app', 'quit').catch(() => {});
  }
  async shot(name: string) {
    await this.page.screenshot({ path: path.join(root, 'shots/e2e', `${name}.png`) });
  }
  /** Ends it whatever state it's in. */
  async stop() {
    await this.browser.close().catch(() => {});
    if (this.isClosed || !this.process.pid) return;
    if (windows) spawnSync('taskkill', ['/pid', String(this.process.pid), '/T', '/F']);
    else this.process.kill('SIGKILL');
    await Promise.race([this.closed, new Promise((resolve) => setTimeout(resolve, 5000))]);
  }
}
type Reply = { ok: true; value: unknown } | { ok: false; error: { message: string } };

async function connect(port: number, child: ChildProcess): Promise<Browser> {
  const address = `http://127.0.0.1:${port}`;
  const late = Date.now() + 40_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`The app stopped while starting (code ${child.exitCode}).`);
    try {
      const reply = await fetch(`${address}/json/version`);
      if (reply.ok) return await chromium.connectOverCDP(address);
    } catch (error) {
      if (Date.now() > late) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
const isFilm = (page: Page) => page.url().endsWith('/stage.html');
async function firstPage(browser: Browser): Promise<Page> {
  const late = Date.now() + 20_000;
  while (Date.now() < late) {
    const page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => !p.url().startsWith('devtools:') && p.url() !== 'about:blank' && !isFilm(p));
    if (page) return page;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The app started but its window didn't open.");
}
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}
