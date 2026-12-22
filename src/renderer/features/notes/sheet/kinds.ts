import type { NoteKind } from '../../../../shared';

export const noteKinds: Array<{ value: NoteKind; label: string; asks: string }> = [
  { value: 'why', label: 'Why', asks: 'Why is it like this?' },
  { value: 'how', label: 'How', asks: 'How does it work?' },
  { value: 'careful', label: 'Careful', asks: 'What could go wrong here?' },
  { value: 'todo', label: 'To do', asks: 'What still has to happen?' },
];
export const kindLabel = (kind: NoteKind): string => noteKinds.find((k) => k.value === kind)?.label ?? 'Why';
