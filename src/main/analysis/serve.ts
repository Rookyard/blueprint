/** The reading side: runs the graph service for one project and answers calls. */
import { type GraphReader, GraphService } from '../../core/analysis/service';
import { Emitter } from '../../core/emitter';
import { AppError } from '../../shared';
import { DiskFolder } from '../platform/disk';
import { outsideFilesFor, slashes } from './outside';
import type { FromReader, Line, ToReader } from './protocol';

export function serveReader(line: Line<FromReader, ToReader>) {
  let service: GraphReader | null = null;
  let counter = 0;
  const lists = new Map<number, (paths: string[]) => void>();

  const open = (root: string, skip: string[]) => {
    const emitter = new Emitter();
    emitter.on('graph:changed', (delta) => line.send({ say: 'delta', delta }));
    const list = () =>
      new Promise<string[]>((resolve) => {
        lists.set(++counter, resolve);
        line.send({ say: 'list', id: counter });
      });
    service = new GraphService(new DiskFolder(root), list, emitter, {
      root: slashes(root),
      outside: outsideFilesFor(root),
      skip,
      onFile: (path) => line.send({ say: 'at', path }),
    });
  };

  const answer = async ({ id, method, args }: Extract<ToReader, { say: 'call' }>) => {
    try {
      const target = service as unknown as Record<string, (...a: unknown[]) => Promise<unknown>> | null;
      if (typeof target?.[method] !== 'function')
        throw new AppError('no-method', `There's no graph.${method}.`);
      const value = await target[method](...args);
      // The desktop follows every update, so it already has the graph itself.
      line.send({ say: 'answer', id, value: method === 'get' ? null : value });
    } catch (error) {
      const shape =
        error instanceof AppError
          ? { code: error.code, message: error.message, hint: error.hint }
          : { code: 'unexpected', message: error instanceof Error ? error.message : String(error) };
      if (!(error instanceof AppError)) console.error(`[analysis] ${method}`, error);
      line.send({ say: 'failed', id, error: shape });
    }
  };

  line.listen((message) => {
    if (message.say === 'open') open(message.root, message.skip);
    else if (message.say === 'call') void answer(message);
    else {
      lists.get(message.id)?.(message.paths);
      lists.delete(message.id);
    }
  });
}
