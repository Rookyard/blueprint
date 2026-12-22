/** What our own agent and the providers say to each other, whichever provider it is. */
import type { ToolSpec } from '../blueprint-tools';
import type { Fetch } from './http';

export interface ToolCall {
  id: string;
  name: string;
  /** Null when the arguments weren't valid JSON. `raw` has what was sent. */
  input: Record<string, unknown> | null;
  raw: string;
}
export interface ToolResult {
  id: string;
  name: string;
  text: string;
  failed: boolean;
}
export type Message =
  | { role: 'person'; text: string }
  | {
      role: 'agent';
      text: string;
      calls: ToolCall[];
      /**
       * The provider's own form of this message. It can hold hidden reasoning that must go back
       * exactly as it came, and only to the same model with the same history before it.
       */
      own?: { by: string; data: unknown };
    }
  | { role: 'results'; results: ToolResult[] };

export interface Model {
  id: string;
  name: string;
  /** How much it can read at once, in tokens. */
  room?: number;
  mostOutput?: number;
  /** It decides by itself how long to think, and can show a summary of it. */
  thinks?: boolean;
  /** The provider's own word for the family it belongs to. */
  line?: string;
}

export interface Question {
  model: Model;
  system: string;
  tools: ToolSpec[];
  messages: Message[];
  signal: AbortSignal;
  /** Keeps the answer short, for a quick hello. */
  brief?: boolean;
}
export type Heard =
  | { type: 'text'; text: string }
  | { type: 'thought'; text: string }
  /** `raw` is everything of the arguments so far. */
  | { type: 'call'; id: string; name: string; raw: string };

export interface Reply {
  message: Extract<Message, { role: 'agent' }>;
  /** `length`: cut off because it was too long. `full`: the whole conversation is too long. */
  stop: 'done' | 'tools' | 'length' | 'full' | 'refused';
  /** Why it was refused, when the provider said so. */
  why?: string;
  usage: { input: number; output: number; costUsd?: number };
}

export interface Connection {
  fetch: Fetch;
  key: string | null;
  /** Without a slash at the end. */
  address: string;
  local: boolean;
}

/** One way of talking to a model. The list people choose from is in the catalog, with the same ids. */
export interface Provider {
  id: string;
  /** For messages. */
  name: string;
  /** The person says where it is. */
  customAddress: boolean;
  needsKey: boolean;
  /** Where it is when the person gave no address. */
  address: string;
  models(connection: Connection, signal: AbortSignal): Promise<Model[]>;
  /** The one to start with, from that list. */
  pick(models: Model[]): Model | undefined;
  /** Hidden reasoning stops being valid when anything before it changes. */
  bindsHistory: boolean;
  ask(connection: Connection, question: Question, heard: (event: Heard) => void): Promise<Reply>;
}

export const ownBy = (provider: string, model: string) => `${provider}/${model}`;
