/** `api.files.read('src/app.ts')` from anywhere in the UI, with errors that keep their code. */
import type { ApiClient, Bridge } from '../shared';
import { AppError, crossesAsText } from '../shared';

let client: ApiClient | null = null;

export function connectApi(next: ApiClient) {
  client = next;
}
export function clientFromBridge(bridge: Bridge): ApiClient {
  const domains = new Map<string, unknown>();
  const listen: Bridge['on'] = (event, listener) =>
    crossesAsText.has(event)
      ? bridge.on(event, (text) => listener(JSON.parse(text as string)))
      : bridge.on(event, listener);
  return new Proxy({} as ApiClient, {
    get(_target, domain: string) {
      if (domain === 'on') return listen;
      const known = domains.get(domain);
      if (known) return known;
      const made = new Proxy(
        {},
        {
          get:
            (_methods, method: string) =>
            async (...args: unknown[]) => {
              const reply = await bridge.call(domain, method, args);
              if (reply.ok) return reply.text === undefined ? reply.value : JSON.parse(reply.text);
              throw new AppError(reply.error.code, reply.error.message, reply.error.hint);
            },
        },
      );
      domains.set(domain, made);
      return made;
    },
  });
}
export const api = new Proxy({} as ApiClient, {
  get(_target, key: keyof ApiClient) {
    if (!client) throw new Error('The app called the api before it was connected.');
    return client[key];
  },
});
