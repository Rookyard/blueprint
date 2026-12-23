/** What the desktop and the process that reads code say to each other. */
import type { AppErrorShape, GraphDelta } from '../../shared';

export type ToReader =
  /** `skip` are files that it stopped at before. */
  | { say: 'open'; root: string; skip: string[] }
  | { say: 'call'; id: number; method: string; args: unknown[] }
  /** Answer to `list`. */
  | { say: 'files'; id: number; paths: string[] };

export type FromReader =
  | { say: 'answer'; id: number; value: unknown }
  | { say: 'failed'; id: number; error: AppErrorShape }
  | { say: 'delta'; delta: GraphDelta }
  /** It begins with a file, or is done with it. */
  | { say: 'at'; path: string | null }
  /** Which files are in the project? The desktop knows what is hidden. */
  | { say: 'list'; id: number };

/** One end of the line. */
export interface Line<Send, Receive> {
  send(message: Send): void;
  listen(listener: (message: Receive) => void): void;
}
