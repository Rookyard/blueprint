/** The providers our own agent can use, and where each one is. */
import { AppError, type ConnectedAgent, type KeyProvider } from '../../../../shared';
import { anthropic } from './anthropic';
import { custom, google, lmstudio, ollama, openrouter } from './compatible';
import type { Fetch } from './http';
import { openai } from './openai';
import type { Connection, Provider } from './types';

const all: Provider[] = [anthropic, openai, google, openrouter, ollama, lmstudio, custom];

/** For the list of ways to connect. */
export const keyProviders: KeyProvider[] = all.map(({ id, name, keysPage, customAddress, needsKey }) => ({
  id,
  name,
  keysPage,
  customAddress,
  needsKey,
}));
/** Where a provider is when the person gives no address. Empty when they have to. */
export const usualAddress = (providerId: string): string =>
  all.find((p) => p.id === providerId)?.address ?? '';

/** This computer or the same network: a plain connection is fine and no key is needed. */
export function isLocal(address: string): boolean {
  let host: string;
  try {
    host = new URL(address).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === '::1' ||
    /^(127|10)\.\d+\.\d+\.\d+$/.test(host) ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host)
  );
}

/** People type `localhost:11434`, or paste the whole address from a guide. */
export function tidyAddress(typed: string): string {
  const text = typed.trim();
  if (text === '') throw new AppError('no-address', 'Type the address of the server first.');
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !isLocal(url.href)) url = new URL(`https://${text}`);
  } catch {
    throw new AppError('bad-address', `"${text}" isn't an address.`, 'Try something like localhost:11434.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError('bad-address', `"${text}" isn't an address.`, 'Try something like localhost:11434.');
  }
  if (url.username || url.password) {
    throw new AppError('bad-address', "Don't put a password in the address. Use the key field.");
  }
  if (url.protocol === 'http:' && !isLocal(url.href)) {
    throw new AppError(
      'not-private',
      `${url.host} would send your code over a connection anyone in between can read.`,
      'Use an address that starts with https.',
    );
  }
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|models|responses)$/, '');
  return `${url.origin}${path === '' ? '/v1' : path}`;
}

/** Finds the provider an agent was connected with, and gets everything ready to talk to it. */
export function connectionFor(
  agent: ConnectedAgent,
  fetch: Fetch,
  key: string | null,
): { provider: Provider; connection: Connection } {
  const provider = all.find((p) => p.id === agent.provider) ?? (agent.address ? custom : undefined);
  if (!provider) throw new AppError('no-provider', `Pick a provider for ${agent.name} first.`);
  const typed = provider.customAddress ? agent.address?.trim() : undefined;
  const address = typed || provider.address === '' ? tidyAddress(typed ?? '') : provider.address;
  const clean = key?.trim() || null;
  if (provider.needsKey && !clean) {
    throw new AppError('no-key', `${agent.name} needs a key from ${provider.name}. Add one in settings.`);
  }
  if (clean && /[^\x21-\x7e]/.test(clean)) {
    throw new AppError('key', 'That key has characters in it that no key has. Copy it again.');
  }
  return { provider, connection: { fetch, key: clean, address, local: isLocal(address) } };
}
