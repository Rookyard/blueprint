/// <reference types="electron-vite/node" />
import { utilityProcess } from 'electron';
import type { Emitter } from '../../core/emitter';
import { PRODUCT } from '../../shared';
import { GraphClient, type ReaderProcess } from './client';
import type { FromReader } from './protocol';
import reader from './reader?modulePath';

/** Reads a project's code in a process of its own. */
export class GraphProcess extends GraphClient {
  constructor(root: string, listFiles: () => Promise<string[]>, emitter: Emitter) {
    super(root, listFiles, emitter, startReader);
  }
}

function startReader(): ReaderProcess {
  const child = utilityProcess.fork(reader, [], {
    serviceName: `${PRODUCT.name} code reader`,
    // Big projects need room for their types.
    execArgv: ['--max-old-space-size=4096'],
    stdio: 'inherit',
  });
  return {
    send: (message) => child.postMessage(message),
    listen: (listener) => {
      child.on('message', (message: FromReader) => listener(message));
    },
    onExit: (listener) => {
      child.on('exit', listener);
    },
    kill: () => {
      child.kill();
    },
  };
}
