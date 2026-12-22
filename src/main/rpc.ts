import { ipcMain, type WebContents } from 'electron';
import type { Api, ApiEvents, Domain, EventName, RpcReply } from '../shared';
import { AppError, crossesAsText } from '../shared';

export type Handlers = { [D in Domain]: Api[D] };

/** Only Blueprint's own window may call in. */
export function serveApi(handlers: Handlers, trusted: () => WebContents | null) {
  ipcMain.handle('api', async (event, domain: unknown, method: unknown, args: unknown): Promise<RpcReply> => {
    try {
      const frame = event.senderFrame;
      if (event.sender !== trusted() || !frame || frame !== event.sender.mainFrame) {
        throw new AppError('not-allowed', 'That call came from somewhere unexpected.');
      }
      if (typeof domain !== 'string' || typeof method !== 'string' || !Array.isArray(args)) {
        throw new AppError('bad-call', 'That call was malformed.');
      }
      const target = Object.hasOwn(handlers, domain) ? handlers[domain as Domain] : undefined;
      const fn = (target as Record<string, unknown> | undefined)?.[method];
      if (typeof fn !== 'function' || method.startsWith('_') || method in Object.prototype) {
        throw new AppError('no-method', `There's no ${domain}.${method}.`);
      }
      const value = await (fn as (...a: unknown[]) => unknown).apply(target, args);
      if (!crossesAsText.has(`${domain}.${method}`)) return { ok: true, value };
      return { ok: true, value: undefined, text: JSON.stringify(value) };
    } catch (error) {
      if (error instanceof AppError) {
        return { ok: false, error: { code: error.code, message: error.message, hint: error.hint } };
      }
      console.error(`[api] ${String(domain)}.${String(method)}`, error);
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: { code: 'unexpected', message } };
    }
  });
}

export function sender(target: () => WebContents | null) {
  return <E extends EventName>(event: E, payload: ApiEvents[E]) => {
    const contents = target();
    if (!contents || contents.isDestroyed()) return;
    contents.send('event', event, crossesAsText.has(event) ? JSON.stringify(payload) : payload);
  };
}
