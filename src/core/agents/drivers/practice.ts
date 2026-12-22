/**
 * The practice agent. It has no account, uses no network and follows a script, and it always
 * says so. What it types is real code that really changes the practice project, so the
 * blueprint, the timeline, the notes and the watch panel all come alive.
 */
import type { PromptInput } from '../../../shared';
import type { AgentDriver, DriverContext, DriverSession, TurnResult } from '../../ports';
import { PRACTICE_KIND } from '../catalog';
import { isOverlapMessage, ownPart } from '../swarm/brief';
import { Player } from './practice/play';
import { type Script, scripts } from './practice/scripts';

/** What it can do, worded so the person can send it as it is. */
export const suggestions = (): string[] => scripts.map((s) => s.suggestion);

/** `pace` 1 is for people to watch. Tests use 0. */
export function createPracticeDriver({ pace = 1 }: { pace?: number } = {}): AgentDriver {
  return {
    handles: (agent) => agent.kind === PRACTICE_KIND,
    check: async () => ({ ok: true, message: 'Ready. This one follows a script, and needs no account.' }),
    start: async (context) => new PracticeSession(context, pace),
  };
}
export const practiceDriver: AgentDriver = createPracticeDriver();

class PracticeSession implements DriverSession {
  private controller: AbortController | null = null;
  private running: Promise<unknown> | null = null;
  private introduced = false;
  private last: Script | null = null;
  constructor(
    private context: DriverContext,
    private pace: number,
  ) {}

  async send(input: PromptInput): Promise<TurnResult> {
    const controller = new AbortController();
    this.controller = controller;
    const player = new Player(this.context, controller.signal, this.pace);
    const turn = this.answer(player, input.text);
    this.running = turn;
    try {
      return await turn;
    } finally {
      this.controller = null;
      this.running = null;
    }
  }
  private async answer(player: Player, text: string): Promise<TurnResult> {
    if (this.last && isOverlapMessage(text)) return player.lookAgain(this.last);
    // In a swarm it hears about everyone's part, and only its own is for it to do.
    const script = this.context.isSample ? pickScript(ownPart(text)) : null;
    if (script) {
      const { introduced } = this;
      this.introduced = true;
      this.last = script;
      return player.play(script, introduced);
    }
    try {
      await player.say(
        this.context.isSample
          ? `I'm the practice agent. I follow a script, so I only know a few things in this project:\n\n${suggestions()
              .map((s) => `- ${s}`)
              .join('\n')}\n\nFor anything else, connect a real agent.`
          : "I'm the practice agent. I follow a script that only knows the practice project, so I can't help with this one. Connect a real agent to work here.",
      );
      return { reason: 'done' };
    } catch {
      return { reason: 'stopped' };
    }
  }
  async stop() {
    this.controller?.abort();
    await this.running?.catch(() => {});
  }
  async close() {
    await this.stop();
  }
}

/** Understands its own suggestions, and free words that clearly point to one of them. */
export function pickScript(text: string): Script | null {
  const plain = text.trim().toLowerCase();
  const exact = scripts.find((s) => plain.includes(s.suggestion.toLowerCase()));
  if (exact) return exact;
  const scores = scripts
    .map((script) => ({ script, score: new Set(plain.match(script.words) ?? []).size }))
    .sort((a, b) => b.score - a.score);
  const [best, next] = scores;
  return best && best.score > 0 && best.score > (next?.score ?? 0) ? best.script : null;
}
