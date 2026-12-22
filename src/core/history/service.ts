/** v0 of the timeline. Owned by the `history` area, which makes it durable and complete. */
import { diffLines } from 'diff';
import type {
  Actor,
  FileEdit,
  GoBackPlan,
  GoBackScope,
  HistoryApi,
  HistoryFilter,
  Moment,
  UndoResult,
} from '../../shared';
import { AppError, newId } from '../../shared';
import type { Emitter } from '../emitter';
import { type Folder, looksBinary, sha256, toText } from '../platform';
import type { ChangeLog } from '../ports';

type Tree = Map<string, string>;

export class HistoryService implements HistoryApi, ChangeLog {
  private turns = new Map<string, { actor: Actor; title: string; detail?: string; paths: Set<string> }>();
  private blobs = new Map<string, Uint8Array>();
  private moments: Moment[] = [];
  private trees = new Map<string, { before: Tree; after: Tree }>();
  private tree: Tree = new Map();
  private plans = new Map<string, GoBackPlan>();

  constructor(
    private folder: Folder,
    private listFiles: () => Promise<string[]>,
    private emitter: Emitter,
  ) {}

  async start() {
    this.tree = await this.readTree();
    this.push('start', { kind: 'app' }, 'Opened the project', [], new Map(this.tree));
  }

  async beginTurn(input: { sessionId: string; actor: Actor; title: string; detail?: string }) {
    this.turns.set(input.sessionId, { ...input, paths: new Set() });
  }
  async endTurn(sessionId: string): Promise<Moment | null> {
    const turn = this.turns.get(sessionId);
    this.turns.delete(sessionId);
    if (!turn) return null;
    return this.recordNow([...turn.paths], turn.actor, turn.title, turn.detail);
  }
  async record(paths: string[], actor: Actor): Promise<Moment | null> {
    const turn = actor.kind === 'agent' ? this.turns.get(actor.sessionId) : undefined;
    if (!turn) return this.recordNow(paths, actor);
    for (const path of paths) turn.paths.add(path);
    return null;
  }

  private async recordNow(
    paths: string[],
    actor: Actor,
    title?: string,
    detail?: string,
  ): Promise<Moment | null> {
    const before = new Map(this.tree);
    const files: FileEdit[] = [];
    for (const path of paths) {
      const bytes = await this.folder.read(path);
      const key = bytes ? await this.keep(bytes) : null;
      const old = this.tree.get(path) ?? null;
      if (key === old) continue;
      files.push(this.describe(path, old, key));
      if (key) this.tree.set(path, key);
      else this.tree.delete(path);
    }
    if (files.length === 0) return null;
    const names = files.map((f) => f.path.split('/').pop());
    const what =
      title ??
      `Changed ${names.slice(0, 2).join(' and ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}`;
    const kind = actor.kind === 'agent' ? 'agent-turn' : actor.kind === 'outside' ? 'outside' : 'edit';
    return this.push(kind, actor, what, files, before, detail);
  }

  private describe(path: string, before: string | null, after: string | null): FileEdit {
    const a = before ? this.blobs.get(before) : undefined;
    const b = after ? this.blobs.get(after) : undefined;
    const binary = Boolean((a && looksBinary(a)) || (b && looksBinary(b)));
    let plus = 0;
    let minus = 0;
    if (!binary) {
      for (const part of diffLines(a ? toText(a) : '', b ? toText(b) : '')) {
        if (part.added) plus += part.count ?? 0;
        if (part.removed) minus += part.count ?? 0;
      }
    }
    const change = !before ? 'added' : !after ? 'removed' : 'changed';
    return { path, change, before, after, plus, minus, binary, symbols: [] };
  }

  private push(
    kind: Moment['kind'],
    actor: Actor,
    title: string,
    files: FileEdit[],
    before: Tree,
    detail?: string,
  ): Moment {
    const moment: Moment = {
      id: newId('m'),
      seq: this.moments.length + 1,
      at: new Date().toISOString(),
      open: false,
      kind,
      actor,
      title,
      detail,
      files,
      sessionId: actor.kind === 'agent' ? actor.sessionId : undefined,
      pinned: false,
    };
    this.moments.push(moment);
    this.trees.set(moment.id, { before, after: new Map(this.tree) });
    this.emitter.emit('history:added', moment);
    return moment;
  }
  private async keep(bytes: Uint8Array) {
    const key = await sha256(bytes);
    this.blobs.set(key, bytes);
    return key;
  }
  private async readTree(): Promise<Tree> {
    const tree: Tree = new Map();
    for (const path of await this.listFiles()) {
      const bytes = await this.folder.read(path);
      if (bytes) tree.set(path, await this.keep(bytes));
    }
    return tree;
  }
  private need(id: string) {
    const moment = this.moments.find((m) => m.id === id);
    const trees = this.trees.get(id);
    if (!moment || !trees) throw new AppError('no-moment', "That point isn't on the timeline anymore.");
    return { moment, trees };
  }

  async list({ filter, before, limit = 100 }: { filter?: HistoryFilter; before?: number; limit?: number }) {
    const all = [...this.moments]
      .reverse()
      .filter((m) => (before ? m.seq < before : true) && matches(m, filter));
    return { moments: all.slice(0, limit), more: all.length > limit };
  }
  async get(id: string) {
    return this.moments.find((m) => m.id === id) ?? null;
  }
  async fileAt(momentId: string, path: string, side: 'before' | 'after') {
    const key = this.need(momentId).trees[side].get(path);
    const bytes = key ? this.blobs.get(key) : undefined;
    if (!bytes) return { text: null, exists: false, binary: false };
    const binary = looksBinary(bytes);
    return { text: binary ? null : toText(bytes), exists: true, binary };
  }
  async treeAt(momentId: string, side: 'before' | 'after') {
    return [...this.need(momentId).trees[side].keys()].sort();
  }
  async checkpoint(label: string) {
    const moment = this.push('checkpoint', { kind: 'you' }, label, [], new Map(this.tree));
    moment.label = label;
    moment.pinned = true;
    return moment;
  }
  async pin(id: string, pinned: boolean, label?: string) {
    const { moment } = this.need(id);
    moment.pinned = pinned;
    if (label !== undefined) moment.label = label;
    this.emitter.emit('history:updated', moment);
    return moment;
  }
  async planGoBack(input: { momentId: string; side: 'after' | 'before'; scope: GoBackScope }) {
    const { moment, trees } = this.need(input.momentId);
    const goal = trees[input.side];
    const { scope } = input;
    const paths =
      scope.kind === 'files' ? scope.paths : [...new Set([...goal.keys(), ...this.tree.keys()])].sort();
    const plan: GoBackPlan = {
      id: newId('plan'),
      target: { momentId: input.momentId, side: input.side },
      scope,
      files: [],
      yourLaterEdits: [],
      skipped: [],
    };
    for (const path of paths) {
      const now = this.tree.get(path) ?? null;
      const then = goal.get(path) ?? null;
      if (now === then) continue;
      const { plus, minus } = this.describe(path, now, then);
      plan.files.push({ path, action: !then ? 'remove' : !now ? 'create' : 'write', plus, minus });
    }
    for (const later of this.moments.filter((m) => m.seq > moment.seq && m.actor.kind === 'you')) {
      for (const file of later.files) {
        if (plan.files.some((f) => f.path === file.path)) {
          plan.yourLaterEdits.push({ path: file.path, momentId: later.id, at: later.at });
        }
      }
    }
    this.plans.set(plan.id, plan);
    return plan;
  }
  async goBack(planId: string) {
    const plan = this.plans.get(planId);
    if (!plan)
      throw new AppError('plan-outdated', 'The project changed since you looked.', 'Look again and confirm.');
    this.plans.delete(planId);
    this.push('safety', { kind: 'app' }, 'Saved before going back', [], new Map(this.tree));
    const { moment, trees } = this.need(plan.target.momentId);
    const goal = trees[plan.target.side];
    const before = new Map(this.tree);
    const edits: FileEdit[] = [];
    for (const { path } of plan.files) {
      const key = goal.get(path) ?? null;
      edits.push(this.describe(path, this.tree.get(path) ?? null, key));
      const bytes = key ? this.blobs.get(key) : undefined;
      if (key && bytes) {
        await this.folder.write(path, bytes);
        this.tree.set(path, key);
      } else {
        await this.folder.remove(path);
        this.tree.delete(path);
      }
    }
    const went = this.push('went-back', { kind: 'you' }, `Went back to "${moment.title}"`, edits, before);
    went.target = moment.id;
    return went;
  }
  async undoOnly(): Promise<UndoResult> {
    return { ok: false, conflicts: [] };
  }
  async storage() {
    let bytes = 0;
    for (const blob of this.blobs.values()) bytes += blob.length;
    return { bytes, moments: this.moments.length, oldest: this.moments[0]?.at ?? null };
  }
}

function matches(moment: Moment, filter?: HistoryFilter): boolean {
  if (!filter) return true;
  if (filter.pinnedOnly && !moment.pinned) return false;
  if (filter.sessionId && moment.sessionId !== filter.sessionId) return false;
  if (filter.path && !moment.files.some((f) => f.path === filter.path)) return false;
  if (filter.symbolId && !moment.files.some((f) => f.symbols.some((s) => s.id === filter.symbolId)))
    return false;
  if (filter.text && !moment.title.toLowerCase().includes(filter.text.toLowerCase())) return false;
  const { actor } = filter;
  if (actor === 'you') return moment.actor.kind === 'you';
  if (actor === 'agents') return moment.actor.kind === 'agent';
  if (actor === 'outside') return moment.actor.kind === 'outside';
  if (actor) return moment.actor.kind === 'agent' && moment.actor.agentId === actor.agentId;
  return true;
}
