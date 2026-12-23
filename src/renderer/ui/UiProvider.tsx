import { Tooltip } from 'radix-ui';
import type { ReactNode } from 'react';
import { QuestionHost } from './Dialog';
import { Titles } from './Titles';

export function UiProvider({ children }: { children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={450} skipDelayDuration={250}>
      {children}
      <QuestionHost />
      <Titles />
    </Tooltip.Provider>
  );
}
