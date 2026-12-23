import type { IsoTime } from './common';

export type UpdateState = {
  /** This copy can look for new versions but can't put them in place, like an unsigned one on a Mac. */
  byHand?: true;
} /** `off`: the person doesn't want it. `not-here`: a build that can't update, like one from source. */ & (
  | { kind: 'off' | 'not-here' }
  | { kind: 'looking' }
  /** This is the newest version. */
  | { kind: 'newest'; at: IsoTime }
  /** `by-hand`: this computer can't put it in place by itself, so `page` has to be opened. */
  | { kind: 'found' | 'by-hand'; version: string; notes?: string; page: string; size?: number }
  | { kind: 'getting'; version: string /** 0 to 1 */; part: number; notes?: string }
  /** It's here. It goes in when the app closes, or right away with `restart`. */
  | { kind: 'ready'; version: string; notes?: string }
  | {
      kind: 'failed';
      why: string;
      at: IsoTime /** Nobody has to be told: no internet, or no version out yet. */;
      quiet: boolean;
    }
);

export interface UpdatesApi {
  state(): Promise<UpdateState>;
  /** Looks now, because the person asked. */
  look(): Promise<UpdateState>;
  /** Downloads what was found. */
  get(): Promise<void>;
  /** Closes the app like the person would, asking about unsaved work, then starts the new version. */
  restart(): Promise<void>;
  /** What's new in this version, the first time it opens after an update. Null otherwise. */
  whatsNew(): Promise<{ version: string; from: string; notes: string } | null>;
}
export interface UpdatesEvents {
  'updates:changed': UpdateState;
}
