import { Check, type Icon } from '@phosphor-icons/react';
import { ContextMenu, DropdownMenu } from 'radix-ui';
import type { ReactElement, RefObject } from 'react';
import { cx } from './cx';
import { Keys } from './Keys';
import css from './Surface.module.css';
import { Hook } from './Wire';

export type MenuItem =
  | {
      label: string;
      icon?: Icon;
      keys?: string;
      danger?: boolean;
      disabled?: boolean;
      checked?: boolean;
      run: () => void;
    }
  | 'divider'
  | { heading: string };

type Kit = typeof DropdownMenu | typeof ContextMenu;
function Items({ kit, items }: { kit: Kit; items: MenuItem[] }) {
  // One item with an icon moves its words to the right, so the others keep the same room free.
  const icons = items.some((item) => item !== 'divider' && 'icon' in item && item.icon);
  return items.map((item, index) => {
    // biome-ignore lint/suspicious/noArrayIndexKey: menus don't reorder while open
    if (item === 'divider') return <kit.Separator key={index} className={css.divider} />;
    if ('heading' in item) {
      return (
        <kit.Label key={item.heading} className={css.menuLabel}>
          {item.heading}
        </kit.Label>
      );
    }
    const Glyph = item.icon;
    const inside = (
      <>
        {Glyph ? <Glyph size={15} aria-hidden="true" /> : icons && <i className={css.noIcon} />}
        <span>{item.label}</span>
        {item.keys && <Keys keys={item.keys} />}
        {item.checked && <Check size={13} aria-hidden="true" />}
      </>
    );
    const className = cx(css.item, item.danger && css.danger);
    return item.checked === undefined ? (
      <kit.Item key={item.label} className={className} disabled={item.disabled} onSelect={item.run}>
        {inside}
      </kit.Item>
    ) : (
      <kit.CheckboxItem
        key={item.label}
        className={className}
        disabled={item.disabled}
        checked={item.checked}
        onSelect={item.run}
      >
        {inside}
      </kit.CheckboxItem>
    );
  });
}

/** Drawn when the menu opens and not before, so what's in it and how wide it is are always of now. */
function Fresh({ kit, items, under }: { kit: Kit; items: MenuProps['items']; under?: MenuProps['under'] }) {
  const now = typeof items === 'function' ? items() : items;
  const inside = <Items kit={kit} items={now} />;
  const wide = under?.current?.offsetWidth;
  return (
    <div className={css.inMenu} style={wide ? { minWidth: wide } : undefined}>
      {inside}
    </div>
  );
}

interface MenuProps {
  items: MenuItem[] | (() => MenuItem[]);
  children: ReactElement;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** The menu is at least as wide as this. For a small button at the end of a bigger one. */
  under?: RefObject<HTMLElement | null>;
}
export function Menu({ items, children, align = 'start', side, under }: MenuProps) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={css.menu}
          align={align}
          side={side}
          sideOffset={1}
          collisionPadding={8}
          arrowPadding={8}
        >
          <Fresh kit={DropdownMenu} items={items} under={under} />
          <DropdownMenu.Arrow asChild>
            <Hook />
          </DropdownMenu.Arrow>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
/** The menu under the right mouse button. Also opens with the keyboard's menu key. */
export function RightClickMenu({
  items,
  children,
}: {
  items: MenuItem[] | (() => MenuItem[]);
  children: ReactElement;
}) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={css.menu} collisionPadding={8}>
          <Fresh kit={ContextMenu} items={items} />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
