/**
 * How the bridge process and the app talk: one JSON message per line over a named pipe that
 * only exists on this computer. Both sides prove they know the session's secret before
 * anything else is said, and the secret itself never travels.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Socket } from 'node:net';
import type { ToolAnswer, ToolSpec } from '../core/agents/drivers/blueprint-tools';
import { PRODUCT } from '../shared/product';

const PREFIX = PRODUCT.slug.toUpperCase();
export const PIPE_VARIABLE = `${PREFIX}_PIPE`;
export const SECRET_VARIABLE = `${PREFIX}_PIPE_SECRET`;
/** Longest line either side accepts. Notes are short, so anything bigger is a mistake. */
const LINE_MOST = 1024 * 1024;

export type FromApp =
  | { type: 'hello'; challenge: string }
  | { type: 'welcome'; proof: string; tools: ToolSpec[] }
  | ({ type: 'answer'; id: number } & ToolAnswer);
export type FromBridge =
  | { type: 'hello'; challenge: string; proof: string }
  | { type: 'use'; id: number; tool: string; input: Record<string, unknown> };

export const newSecret = (): string => randomBytes(32).toString('hex');
export const newChallenge = (): string => randomBytes(24).toString('hex');
export function proofOf(secret: string, side: 'app' | 'bridge', challenge: string): string {
  return createHmac('sha256', secret).update(`${side}:${challenge}`).digest('hex');
}
export function sameProof(a: unknown, b: string): boolean {
  if (typeof a !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function sendLine(socket: Socket, message: FromApp | FromBridge) {
  if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
}

/** Calls `onMessage` for every line. Garbage or an endless line closes the connection. */
export function readLines<T>(socket: Socket, onMessage: (message: T) => void) {
  let rest = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    rest += chunk;
    const lines = rest.split('\n');
    rest = lines.pop() ?? '';
    if (rest.length > LINE_MOST) return socket.destroy();
    for (const line of lines) {
      if (socket.destroyed) return;
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return socket.destroy();
      }
      if (typeof message !== 'object' || message === null) return socket.destroy();
      onMessage(message as T);
    }
  });
}
