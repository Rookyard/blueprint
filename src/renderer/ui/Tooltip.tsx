import { Tooltip as Base } from 'radix-ui';
import { type ComponentProps, type ReactElement, type ReactNode, useState } from 'react';
import { Keys } from './Keys';
import css from './Surface.module.css';

interface Props {
  /** With no words there's nothing to show right now, and it stays around the button all the same. */
  text: ReactNode;
  keys?: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
  children: ReactElement;
}
/** The corner that points at what it's about, in dots of two pixels. */
export function Tip(props: ComponentProps<'svg'>) {
  return (
    <svg
      {...props}
      className={css.tip}
      width={12}
      height={6}
      viewBox="0 0 12 6"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <path d="M0 0h12v2h-2v2h-2v2h-4v-2h-2v-2h-2z" />
    </svg>
  );
}
export function Tooltip({ text, keys, side = 'bottom', children }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Base.Root open={open && text !== ''} onOpenChange={setOpen}>
      <Base.Trigger asChild>{children}</Base.Trigger>
      <Base.Portal>
        <Base.Content className={css.tooltip} side={side} sideOffset={3} collisionPadding={8}>
          {text}
          {keys && <Keys keys={keys} />}
          <Base.Arrow asChild>
            <Tip />
          </Base.Arrow>
        </Base.Content>
      </Base.Portal>
    </Base.Root>
  );
}
