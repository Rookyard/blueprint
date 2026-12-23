import type { SymbolKind } from '../../../../shared';

/** The same colors as the boxes in the blueprint. */
export const kindColor: Record<SymbolKind, string> = {
  function: 'var(--box-function)',
  method: 'var(--box-function)',
  component: 'var(--box-component)',
  hook: 'var(--box-hook)',
  class: 'var(--box-class)',
  type: 'var(--box-value)',
  value: 'var(--box-value)',
  style: 'var(--box-value)',
  file: 'var(--box-file)',
};
export const kindName: Record<SymbolKind, string> = {
  function: 'function',
  method: 'method',
  component: 'component',
  hook: 'hook',
  class: 'class',
  type: 'type',
  value: 'value',
  style: 'style',
  file: 'file',
};
