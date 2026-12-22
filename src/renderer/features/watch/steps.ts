/** Turns a conversation into the things an agent did, one step each. */
import type { ChatItem, IsoTime, ProjectPath, ToolKind } from '../../../shared';
import { heldBack } from '../../state/agents';

type ToolItem = Extract<ChatItem, { type: 'tool' }>;
type TurnEnd = Extract<ChatItem, { type: 'turn-end' }>;
type You = Extract<ChatItem, { type: 'you' }>;

export interface Step {
  id: string;
  at: IsoTime;
  doing: ToolKind;
  status: ToolItem['status'];
  title: string;
  path?: ProjectPath;
  line?: number;
  edit?: { before: string | null; after: string };
  output?: string;
}

export interface Turn {
  id: string;
  asked: You | null;
  steps: Step[];
  /** Missing while the agent is still working. */
  end: TurnEnd | null;
}

export function stepsOf(item: ToolItem): Step[] {
  const common = {
    at: item.at,
    doing: item.kind,
    status: item.status,
    title: item.title,
    output: item.output,
  };
  if (item.edits.length > 0) {
    return item.edits.map((edit, index) => ({
      ...common,
      // Some agents report an edit as "other". The edit itself says what it is.
      doing: item.kind === 'delete' || item.kind === 'move' ? item.kind : 'edit',
      id: `${item.id}:${index}`,
      path: edit.path,
      line: item.places.find((p) => p.path === edit.path)?.line,
      edit: { before: edit.before, after: edit.after },
    }));
  }
  const place = item.places[0];
  return [{ ...common, id: `${item.id}:0`, path: place?.path, line: place?.line }];
}

/** The latest request and everything that came after it. Null before the first one. */
export function lastTurn(items: ChatItem[]): Turn | null {
  let start = items.findLastIndex((i) => i.type === 'you');
  if (start === -1) {
    const end = items.findLastIndex((i) => i.type === 'turn-end');
    start = items.slice(0, Math.max(0, end)).findLastIndex((i) => i.type === 'turn-end') + 1;
  }
  const mine = items.slice(start);
  const first = mine[0];
  if (!first) return null;
  const steps: Step[] = [];
  const held = heldBack(mine);
  let end: TurnEnd | null = null;
  for (const item of mine) {
    if (item.type === 'turn-end') end = item;
    if (item.type !== 'tool' || held.has(item.id)) continue;
    for (const step of stepsOf(item)) {
      const last = steps.at(-1);
      // Reading one file in several bites is one step.
      if (last && step.doing === 'read' && last.doing === 'read' && last.path === step.path && step.path) {
        steps[steps.length - 1] = { ...step, id: last.id, at: last.at };
      } else {
        steps.push(step);
      }
    }
  }
  return { id: first.id, asked: first.type === 'you' ? first : null, steps, end };
}

/** A question the agent is waiting on. */
export function openAsk(items: ChatItem[]): Extract<ChatItem, { type: 'ask' }> | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.type === 'ask' && item.answer === undefined) return item;
    if (item?.type === 'turn-end' || item?.type === 'you') return null;
  }
  return null;
}

/** Three or more looks in a row become one line, so reading around doesn't bury the edits. */
export function rowsOf(steps: Step[], keep: string | null): Array<Step | Step[]> {
  const rows: Array<Step | Step[]> = [];
  let run: Step[] = [];
  const looks = (s: Step) => (s.doing === 'read' || s.doing === 'search') && s.status === 'done';
  const flush = () => {
    if (run.length > 2 && !run.some((s) => s.id === keep)) rows.push(run);
    else rows.push(...run);
    run = [];
  };
  for (const step of steps) {
    if (looks(step)) run.push(step);
    else {
      flush();
      rows.push(step);
    }
  }
  flush();
  return rows;
}
