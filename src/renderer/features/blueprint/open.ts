/** What commands such as "Find a box" talk to: the blueprint that was used last. */
export interface OpenBlueprint {
  find: () => void;
  out: () => void;
  fit: () => void;
  toggleList: () => void;
}
export const openBlueprint: { current: OpenBlueprint | null } = { current: null };
