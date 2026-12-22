/** What each agent in a swarm is told, on top of its own part. */
import type { ProjectPath, Swarm, SwarmMember } from '../../../shared';

const places = (area: ProjectPath[]) => (area.length > 0 ? ` (in ${area.join(', ')})` : '');

export function memberBrief(swarm: Swarm, member: SwarmMember, nameOf: (m: SwarmMember) => string): string {
  const others = swarm.members.filter((m) => m !== member);
  const lines = [
    `You're one of ${swarm.members.length} agents working on the same project at the same time.`,
    '',
    `The goal for everyone: ${swarm.goal}`,
    '',
    `Your part: ${member.brief}`,
  ];
  if (member.area.length > 0) {
    lines.push(`Stay in: ${member.area.join(', ')}. Read anything you like, change only what's there.`);
  }
  if (others.length > 0) {
    lines.push('', 'What the others are doing. Leave these parts to them:');
    for (const other of others) lines.push(`- ${nameOf(other)}: ${other.brief}${places(other.area)}`);
  }
  lines.push(
    '',
    swarm.workspace === 'own-copy'
      ? "You have your own copy of the project, so you won't see the others' changes. Your work is merged into the project when you're done. Keep changes small and to the point, so it merges cleanly. The installed packages (node_modules) are shared with the real project: don't install, update or remove any. Say which ones you need."
      : "Everyone works in the same folder. Files can change while you work: read a file again right before you change it, and never undo a change you didn't make.",
    "If your part needs something that belongs to another agent, don't build it yourself. Say what you need at the end.",
  );
  return lines.join('\n');
}

/** From everything a member was told, only what it should do itself. The rest is about the others. */
export const ownPart = (told: string): string =>
  /^Your part: ([\s\S]+?)(?=\nStay in: |\n\nWhat the others are doing|\n\nEveryone works |\n\nYou have your own )/m.exec(
    told,
  )?.[1] ?? told;

const OVERLAP = 'While you were working, someone else changed the same thing as you:';
export const isOverlapMessage = (text: string): boolean => text.startsWith(OVERLAP);

export interface OverlapNews {
  path: ProjectPath;
  /** The function both changed. Missing when it's about the whole file. */
  name?: string;
  who: string[];
}
export function overlapMessage(news: OverlapNews[]): string {
  const lines = news.map(
    (n) => `- ${n.name ? `${n.name} in ${n.path}` : n.path}, also changed by ${n.who.join(' and ')}`,
  );
  return [
    OVERLAP,
    ...lines,
    '',
    'Read it as it is now and check that both changes still work together. Fix what got lost or no longer fits, without undoing their part. If everything is fine, say so in one line.',
  ].join('\n');
}

export function splitPrompt(goal: string, parts: number): string {
  return [
    `Plan how ${parts} agents could work on this at the same time, in this project:`,
    '',
    goal,
    '',
    'Look around as much as you need, but only plan: change no files and run nothing that changes anything.',
    `Give each agent a part that can be done without waiting for the others, in different files wherever possible. Make exactly ${parts} parts.`,
    'End your answer with only this JSON, nothing after it:',
    '[{"brief": "what this agent should do, in two or three plain sentences", "area": ["folder or file it should stay in"]}]',
  ].join('\n');
}

/** Finds the list in an agent's answer, wherever it put it. Null when there isn't a usable one. */
export function readSplit(answer: string): Array<{ brief: string; area: string[] }> | null {
  for (let end = answer.lastIndexOf(']'); end !== -1; end = answer.lastIndexOf(']', end - 1)) {
    for (let start = answer.lastIndexOf('[', end); start !== -1; start = answer.lastIndexOf('[', start - 1)) {
      let raw: unknown;
      try {
        raw = JSON.parse(answer.slice(start, end + 1));
      } catch {
        if (start === 0) break;
        continue;
      }
      if (Array.isArray(raw) && raw.length > 0 && raw.every((p) => typeof p?.brief === 'string')) {
        return raw.map((p) => ({
          brief: String(p.brief).trim(),
          area: Array.isArray(p.area) ? p.area.filter((a: unknown) => typeof a === 'string') : [],
        }));
      }
      if (start === 0) break;
    }
    if (end === 0) break;
  }
  return null;
}
