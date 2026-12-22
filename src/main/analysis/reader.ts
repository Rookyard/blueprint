/** Starts in a process of its own, so reading a big project never makes the window stutter. */
import type { FromReader, ToReader } from './protocol';
import { serveReader } from './serve';

const port = process.parentPort;
if (port) {
  serveReader({
    send: (message: FromReader) => port.postMessage(message),
    listen: (listener) => port.on('message', (event) => listener(event.data as ToReader)),
  });
}
