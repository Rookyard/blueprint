import { useEffect, useState } from 'react';
import type { Part, SymbolId } from '../../../shared';
import { api } from '../../api';
import { useGraph } from '../../state/graph';
import { type Subject, subjectOf } from './slicing';

export interface PartsState {
  subject: Subject | null;
  parts: Part[];
  /** `reading` only the first time. Later the old parts stay until the new ones are here. */
  state: 'reading' | 'ready' | 'failed';
}
/** The parts of a box or file, read again when its code changes or moves. */
export function useParts(id: SymbolId): PartsState {
  const graph = useGraph((s) => s.graph);
  const subject = subjectOf(graph, id);
  const version = subject?.version;
  const [found, setFound] = useState<{ id: SymbolId; parts: Part[]; failed: boolean } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version means the parts have changed
  useEffect(() => {
    let current = true;
    api.graph.parts(id).then(
      (parts) => current && setFound({ id, parts, failed: false }),
      () => current && setFound({ id, parts: [], failed: true }),
    );
    return () => {
      current = false;
    };
  }, [id, version]);
  const mine = found?.id === id ? found : null;
  return {
    subject,
    parts: mine?.parts ?? [],
    state: !mine ? 'reading' : mine.failed ? 'failed' : 'ready',
  };
}
