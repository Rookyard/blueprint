/**
 * A WebSocket to a debugger on this computer, and nowhere else. It's this small because it only has to
 * talk to Node's inspector, and because the one that comes with Node may go through a company's proxy,
 * where 127.0.0.1 is another computer.
 */
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { Socket } from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import { AppError } from '../../../shared';

const HERE = '127.0.0.1';
/** Far more than a debugger ever says at once. */
const LONGEST = 512 * 1024 * 1024;

export interface Line {
  send(text: string): void;
  close(): void;
  readonly open: boolean;
}
export interface LineEvents {
  message(text: string): void;
  closed(): void;
}

const nobody = (port: number) =>
  new AppError(
    'no-debugger',
    `No program is waiting for a debugger on port ${port}.`,
    'Start it with node --inspect, or check the number.',
  );

/** Asks the program on this port what it is. Only ever this computer. */
export function askPort(
  port: number,
  timeout = 3000,
): Promise<Array<{ id: string; title: string; url: string }>> {
  return new Promise((resolve, reject) => {
    const request = http.get(
      { host: HERE, port, path: '/json/list', timeout, agent: false, headers: { host: `${HERE}:${port}` } },
      (answer) => {
        const decoder = new StringDecoder('utf8');
        let text = '';
        answer.on('data', (chunk: Buffer) => {
          text += decoder.write(chunk);
          if (text.length > 1_000_000) request.destroy(nobody(port));
        });
        answer.on('end', () => {
          try {
            const list = JSON.parse(text) as Array<Record<string, unknown>>;
            const found = list
              .map((one) => ({
                // Only the name of the program is taken from the answer, never where to connect to.
                id: /\/([\w-]+)$/.exec(String(one.webSocketDebuggerUrl ?? ''))?.[1] ?? '',
                title: String(one.title ?? ''),
                url: String(one.url ?? ''),
              }))
              .filter((one) => one.id !== '');
            resolve(found);
          } catch {
            reject(nobody(port));
          }
        });
      },
    );
    request.on('timeout', () => request.destroy(nobody(port)));
    request.on('error', (error) => reject(error instanceof AppError ? error : nobody(port)));
  });
}

/** Connects to `ws://127.0.0.1:port/id`. */
export function connect(port: number, id: string, events: LineEvents, timeout = 10_000): Promise<Line> {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString('base64');
    const request = http.request({
      host: HERE,
      port,
      path: `/${id}`,
      timeout,
      agent: false,
      headers: {
        host: `${HERE}:${port}`,
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': key,
      },
    });
    request.on('timeout', () => request.destroy(nobody(port)));
    request.on('error', () => reject(nobody(port)));
    request.on('response', (answer) => {
      answer.resume();
      reject(nobody(port));
    });
    request.on('upgrade', (answer, socket, head) => {
      const expected = createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');
      if (answer.headers['sec-websocket-accept'] !== expected) {
        socket.destroy();
        return reject(nobody(port));
      }
      resolve(talk(socket as Socket, head, events));
    });
    request.end();
  });
}

function talk(socket: Socket, head: Buffer, events: LineEvents): Line {
  let open = true;
  /** What came in and isn't a whole frame yet. Joined only once there's enough. */
  let chunks: Buffer[] = [];
  let held = 0;
  let wanted = 2;
  let message: Buffer[] = [];

  const over = () => {
    if (!open) return;
    open = false;
    events.closed();
  };
  const frame = (kind: number, body: Buffer) => {
    if (socket.destroyed || !socket.writable) return;
    const mask = randomBytes(4);
    const start = Buffer.alloc(body.length < 126 ? 2 : body.length < 65_536 ? 4 : 10);
    start[0] = 0x80 | kind;
    if (body.length < 126) start[1] = 0x80 | body.length;
    else if (body.length < 65_536) {
      start[1] = 0x80 | 126;
      start.writeUInt16BE(body.length, 2);
    } else {
      start[1] = 0x80 | 127;
      start.writeBigUInt64BE(BigInt(body.length), 2);
    }
    const hidden = Buffer.from(body);
    for (let i = 0; i < hidden.length; i++) hidden[i] = (hidden[i] as number) ^ (mask[i & 3] as number);
    socket.write(Buffer.concat([start, mask, hidden]));
  };

  const read = () => {
    while (open && held >= wanted) {
      const data = chunks.length === 1 ? (chunks[0] as Buffer) : Buffer.concat(chunks, held);
      chunks = [data];
      const first = data[0] as number;
      const second = data[1] as number;
      const masked = (second & 0x80) !== 0;
      let length = second & 0x7f;
      let at = 2;
      if (length === 126) {
        if (held < 4) {
          wanted = 4;
          return;
        }
        length = data.readUInt16BE(2);
        at = 4;
      } else if (length === 127) {
        if (held < 10) {
          wanted = 10;
          return;
        }
        length = Number(data.readBigUInt64BE(2));
        at = 10;
      }
      if (length > LONGEST || masked) return void socket.destroy();
      if (held < at + length) {
        wanted = at + length;
        return;
      }
      const body = data.subarray(at, at + length);
      const rest = data.subarray(at + length);
      chunks = rest.length > 0 ? [rest] : [];
      held = rest.length;
      wanted = 2;
      const kind = first & 0x0f;
      if (kind === 8) {
        frame(8, body.subarray(0, 2));
        socket.end();
        over();
      } else if (kind === 9) frame(10, body);
      else if (kind <= 2) {
        message.push(body);
        if ((first & 0x80) === 0) continue;
        const whole = message.length === 1 ? body : Buffer.concat(message);
        message = [];
        events.message(whole.toString('utf8'));
      }
    }
  };
  const take = (chunk: Buffer) => {
    if (chunk.length === 0) return;
    chunks.push(chunk);
    held += chunk.length;
    if (held >= wanted) read();
  };
  socket.setTimeout(0);
  socket.setNoDelay(true);
  socket.on('data', take);
  socket.on('error', () => socket.destroy());
  socket.on('end', () => socket.end());
  socket.on('close', over);
  // The first words may have come along with the handshake. Whoever connects listens a moment later.
  setImmediate(() => take(head));

  return {
    get open() {
      return open;
    },
    send: (text) => frame(1, Buffer.from(text, 'utf8')),
    close: () => {
      if (!open) return;
      frame(8, Buffer.from([0x03, 0xe8]));
      socket.end();
      setTimeout(() => socket.destroy(), 500).unref();
      over();
    },
  };
}
