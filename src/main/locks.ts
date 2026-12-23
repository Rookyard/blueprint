/**
 * What keeps the window from doing anything it shouldn't. The window shows Blueprint's own files and
 * nothing else: no web pages, no other files on the computer, no camera, no network.
 * "Locks" in docs/ARCHITECTURE.md explains each one.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { app, protocol, session } from 'electron';

/** The app's own address. Unlike `file://`, it can't reach the rest of the disk. */
const SCHEME = 'app';
const HOST = 'window';
const RULES = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};
/** The clipboard, for copy and paste buttons. Nothing else is ever granted. */
const GRANTED = new Set(['clipboard-read', 'clipboard-sanitized-write']);

const devServer = () => (app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL);
/** What the window opens. A web address only while developing, never in the installed app. */
export const startPage = (page = 'index.html') => {
  const dev = devServer();
  return dev ? new URL(page, dev).href : `${SCHEME}://${HOST}/${page}`;
};

/** Call once, before the app is ready. */
export function prepareLocks() {
  // Test computers run as root, where Chromium's sandbox can't start and says so with this switch.
  if (!app.commandLine.hasSwitch('no-sandbox')) app.enableSandbox();
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
  ]);
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('will-redirect', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}

/** Call once the app is ready, before the first window. */
export function closeLocks(root = path.join(import.meta.dirname, '../renderer')) {
  protocol.handle(SCHEME, (request) => serve(root, request.url));
  const { defaultSession } = session;
  defaultSession.setPermissionRequestHandler((_contents, permission, decide) =>
    decide(GRANTED.has(permission)),
  );
  defaultSession.setPermissionCheckHandler((_contents, permission) => GRANTED.has(permission));
  defaultSession.setDevicePermissionHandler(() => false);
  // Chromium wants to fetch a spelling dictionary from the internet the first time it starts.
  defaultSession.setSpellCheckerDictionaryDownloadURL(`${SCHEME}://${HOST}/no-dictionaries/`);
  defaultSession.setSpellCheckerEnabled(false);
  // The content rules already stop the page from loading anything from outside. This stops it at the door too.
  const ours = [`${SCHEME}://${HOST}/`, 'devtools:', 'data:', 'blob:'];
  const dev = devServer();
  if (dev) ours.push(dev, dev.replace(/^http/, 'ws'));
  defaultSession.webRequest.onBeforeRequest((details, decide) => {
    const fromWindow = details.webContentsId !== undefined;
    decide({ cancel: fromWindow && !ours.some((start) => details.url.startsWith(start)) });
  });
}

export async function serve(root: string, address: string): Promise<Response> {
  const nothing = () => new Response('Not found', { status: 404 });
  try {
    const url = new URL(address);
    if (url.host !== HOST) return nothing();
    const file = path.resolve(root, `.${decodeURIComponent(url.pathname)}`);
    const relative = path.relative(root, file);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return nothing();
    const bytes = await fs.readFile(file);
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'content-security-policy': RULES,
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-cache',
      },
    });
  } catch {
    return nothing();
  }
}
