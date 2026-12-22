import { create } from 'zustand';
import type { GraphDelta, ProjectGraph, SymbolId, SymbolNode, Wire } from '../../shared';
import { api } from '../api';

interface GraphState {
  graph: ProjectGraph;
  /** Wires by the box they start from and the box they end at. */
  out: Map<SymbolId, Wire[]>;
  into: Map<SymbolId, Wire[]>;
}
const empty: ProjectGraph = { version: 0, status: 'empty', files: {}, symbols: {}, wires: {}, areas: [] };
export const useGraph = create<GraphState>(() => ({ graph: empty, out: new Map(), into: new Map() }));

function indexed(graph: ProjectGraph): GraphState {
  const out = new Map<SymbolId, Wire[]>();
  const into = new Map<SymbolId, Wire[]>();
  for (const wire of Object.values(graph.wires)) {
    const a = out.get(wire.from);
    if (a) a.push(wire);
    else out.set(wire.from, [wire]);
    const b = into.get(wire.to);
    if (b) b.push(wire);
    else into.set(wire.to, [wire]);
  }
  return { graph, out, into };
}
function patch<T>(base: Record<string, T>, change: Record<string, T | null>): Record<string, T> {
  const next = { ...base };
  for (const [key, value] of Object.entries(change)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}
export function applyDelta(graph: ProjectGraph, delta: GraphDelta): ProjectGraph {
  return {
    version: delta.version,
    status: delta.status,
    progress: delta.progress,
    files: patch(graph.files, delta.files),
    symbols: patch(graph.symbols, delta.symbols),
    wires: patch(graph.wires, delta.wires),
    areas: delta.areas ?? graph.areas,
  };
}

export const useSymbol = (id: SymbolId | null | undefined): SymbolNode | undefined =>
  useGraph((s) => (id ? s.graph.symbols[id] : undefined));

/** Goes up with every project and every question, so a late answer about another project is dropped. */
let asked = 0;
async function reload() {
  const mine = ++asked;
  const graph = await api.graph.get();
  // The whole graph takes as long as the reading does. Updates that came meanwhile can be newer.
  if (mine === asked && graph.version >= useGraph.getState().graph.version) useGraph.setState(indexed(graph));
}
export function startGraph(): void {
  api.on('graph:changed', (delta) => {
    const { graph } = useGraph.getState();
    // A gap means an update was missed, so read the whole thing again.
    if (graph.version !== 0 && delta.version > graph.version + 1) void reload();
    else useGraph.setState(indexed(applyDelta(graph, delta)));
  });
  api.on('projects:opened', () => void reload());
  api.on('projects:closed', () => {
    asked++;
    useGraph.setState(indexed(empty));
  });
  void api.projects.current().then((project) => (project ? reload() : undefined));
}
