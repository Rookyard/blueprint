export type Strength = 'light' | 'medium' | 'strong';

export interface Tea {
  id: string;
  name: string;
  /** Water temperature in Celsius. */
  heat: number;
  /** Seconds for a medium cup. */
  steep: number;
  strength: Strength;
}

export const teas: Tea[] = [
  { id: 'sencha', name: 'Sencha', heat: 75, steep: 75, strength: 'light' },
  { id: 'assam', name: 'Assam', heat: 98, steep: 240, strength: 'strong' },
  { id: 'oolong', name: 'Oolong', heat: 90, steep: 180, strength: 'medium' },
  { id: 'rooibos', name: 'Rooibos', heat: 100, steep: 300, strength: 'medium' },
  { id: 'mint', name: 'Mint', heat: 95, steep: 270, strength: 'light' },
];
