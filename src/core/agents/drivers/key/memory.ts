/** What the agent remembers of a conversation, and how it forgets when that gets too long. */
import type { Message, Provider } from './types';

/** For a provider that doesn't say how much its model can read at once. */
const ROOM = { cloud: 128_000, local: 32_000 };
/** More than this costs the person a lot and rarely helps, even when the model could take it. */
const MOST = 180_000;
const LEFT_OUT = '[Left out to make room. Use the tool again if you still need this.]';
const TEXT_LEFT_OUT = '[left out to make room]';
/** The newest rounds always stay as they are. */
const KEEP_ROUNDS = 3;

export class Memory {
  messages: Message[] = [];
  /** Tokens for each character, corrected with what the provider counts. */
  private rate = 0.3;
  private learnedRoom = Number.POSITIVE_INFINITY;
  /** Files it changed so far, to remind it when older steps are gone. */
  readonly changed = new Set<string>();

  add(message: Message) {
    this.messages.push(message);
  }
  /** The size of everything, in characters. */
  private size(messages = this.messages): number {
    let total = 0;
    for (const m of messages) {
      if (m.role === 'person') total += m.text.length;
      else if (m.role === 'results') for (const r of m.results) total += r.text.length + 40;
      else if (m.own) total += JSON.stringify(m.own.data).length;
      else total += m.text.length + m.calls.reduce((sum, c) => sum + c.raw.length + 60, 0);
    }
    return total;
  }
  /** Call after an answer: `extra` is the size of what was sent besides the messages. */
  learn(inputTokens: number, sentSize: number) {
    if (inputTokens > 500 && sentSize > 1000) {
      this.rate = Math.min(0.7, Math.max(0.15, inputTokens / sentSize));
    }
  }
  sentSize(extra: number): number {
    return this.size() + extra;
  }

  /** The provider said it was too much. Believe it, whatever its list of models says. */
  tooMuch(extra: number) {
    this.learnedRoom = Math.min(this.learnedRoom, (this.size() + extra) * this.rate * 0.7);
  }

  /**
   * Makes the conversation fit. Old tool output goes first, then old file texts, then whole old
   * steps. What the person asked for always stays. True when something was left out.
   */
  fit(room: number | undefined, local: boolean, extra: number, provider: Provider): boolean {
    const most = Math.min(room ?? (local ? ROOM.local : ROOM.cloud), MOST / 0.75, this.learnedRoom) * 0.75;
    const tokens = () => (this.size() + extra) * this.rate;
    if (tokens() <= most) return false;
    // Going well below the limit means this happens rarely, which keeps the provider's cache useful.
    const goal = most * 0.55;
    const kept = this.newestRounds();

    for (let i = 0; i < kept && tokens() > goal; i++) {
      const message = this.messages[i];
      if (message?.role !== 'results') continue;
      this.messages[i] = {
        role: 'results',
        results: message.results.map((r) => (r.text.length > 300 ? { ...r, text: LEFT_OUT } : r)),
      };
    }
    for (let i = 0; i < kept && tokens() > goal; i++) {
      const message = this.messages[i];
      if (message?.role !== 'agent' || message.calls.length === 0) continue;
      const calls = message.calls.map((c) => {
        const input = Object.fromEntries(
          Object.entries(c.input ?? {}).map(([key, value]) => [
            key,
            typeof value === 'string' && value.length > 300 ? TEXT_LEFT_OUT : value,
          ]),
        );
        return { ...c, input, raw: JSON.stringify(input) };
      });
      this.messages[i] = { role: 'agent', text: message.text, calls };
    }
    if (tokens() > goal) this.dropOldRounds(kept);
    if (tokens() > most) this.squeezeNewest(goal / this.rate - extra);
    if (provider.bindsHistory) this.forgetReasoning();
    return true;
  }

  /** Hidden reasoning belongs to the exact history it was made in, so after a change it all goes. */
  forgetReasoning(): boolean {
    let any = false;
    this.messages = this.messages.map((m) => {
      if (m.role !== 'agent' || !m.own) return m;
      any = true;
      return { role: 'agent', text: m.text, calls: m.calls };
    });
    return any;
  }

  /** Where the newest rounds start. A round is an answer and the results that followed it. */
  private newestRounds(): number {
    let rounds = 0;
    for (let i = this.messages.length - 1; i > 0; i--) {
      if (this.messages[i]?.role === 'agent' && ++rounds === KEEP_ROUNDS) return i;
    }
    return 0;
  }
  private dropOldRounds(from: number) {
    if (from === 0) return;
    const words = this.messages
      .slice(0, from)
      .filter((m): m is Extract<Message, { role: 'person' }> => m.role === 'person')
      .map((m) => (m.text.length > 6000 ? `${m.text.slice(0, 6000)}\n[the rest was left out]` : m.text));
    const files = [...this.changed];
    const reminder = [
      '[The steps before this were left out to make room.',
      files.length > 0
        ? ` Files you changed so far: ${files.join(', ')}.`
        : ' You have not changed any files yet.',
      ' Read a file again before you change it.]',
    ].join('');
    this.messages = [
      { role: 'person', text: [...words, reminder].join('\n\n') },
      ...this.messages.slice(from),
    ];
  }

  /** The newest steps alone are too much, for example many files read at once by a small model. */
  private squeezeNewest(room: number) {
    const last = this.messages.length - 1;
    this.messages = this.messages.map((message, i) =>
      message.role !== 'results' || i === last
        ? message
        : {
            role: 'results',
            results: message.results.map((r) => (r.text.length > 300 ? { ...r, text: LEFT_OUT } : r)),
          },
    );
    const newest = this.messages[last];
    if (newest?.role !== 'results') return;
    const others = this.size(this.messages.slice(0, last));
    const each = Math.max(1200, Math.floor((room - others) / newest.results.length));
    this.messages[last] = {
      role: 'results',
      results: newest.results.map((r) =>
        r.text.length > each
          ? { ...r, text: `${r.text.slice(0, each)}\n[Cut short to make room. Ask for a smaller part.]` }
          : r,
      ),
    };
  }

  /**
   * Every call needs a result, or the provider refuses the whole conversation. Fills the gaps
   * after a stop.
   */
  settle(why: string) {
    const last = this.messages.at(-1);
    if (last?.role !== 'agent' || last.calls.length === 0) return;
    this.add({
      role: 'results',
      results: last.calls.map((c) => ({ id: c.id, name: c.name, text: why, failed: true })),
    });
  }
}
