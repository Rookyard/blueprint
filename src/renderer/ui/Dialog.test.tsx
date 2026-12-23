// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { askPerson, Button, Dialog, Menu, RightClickMenu } from '.';
import { UiProvider } from './UiProvider';

afterEach(cleanup);
const named = (name: string) => screen.getByRole('button', { name });
const keyboardIsOn = (element: HTMLElement) => waitFor(() => expect(document.activeElement).toBe(element));

function Page() {
  const [open, setOpen] = useState<'first' | 'second' | null>(null);
  const [there, setThere] = useState(true);
  const items = [{ label: 'Open it', run: () => setOpen('first') }];
  return (
    <UiProvider>
      <button type="button" onClick={() => setOpen('first')}>
        Straight
      </button>
      <Menu items={items}>
        <button type="button">More</button>
      </Menu>
      <RightClickMenu items={items}>
        <button type="button">Row</button>
      </RightClickMenu>
      <section aria-label="List" tabIndex={-1}>
        {there && (
          <button type="button" onClick={() => setOpen('second')}>
            Remove me
          </button>
        )}
      </section>
      {open === 'first' && (
        <Dialog
          open
          onClose={() => setOpen(null)}
          title="First"
          actions={
            <button type="button" onClick={() => setOpen('second')}>
              On to the next
            </button>
          }
        />
      )}
      {open === 'second' && (
        <Dialog open onClose={() => setOpen(null)} title="Second">
          <button type="button" onClick={() => setThere(false)}>
            Really remove
          </button>
        </Dialog>
      )}
    </UiProvider>
  );
}

describe('closing a dialog gives the keyboard back', () => {
  it('to the button that opened it', async () => {
    render(<Page />);
    named('Straight').focus();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('dialog');
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    await userEvent.keyboard('{Escape}');
    await keyboardIsOn(named('Straight'));
  });
  it('to the button of the menu it was opened from', async () => {
    render(<Page />);
    named('More').focus();
    await userEvent.keyboard('{Enter}{Enter}');
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await keyboardIsOn(named('More'));
  });
  it('to what was under the right mouse button', async () => {
    render(<Page />);
    named('Row').focus();
    await userEvent.pointer({ keys: '[MouseRight]', target: named('Row') });
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Open it' }));
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await keyboardIsOn(named('Row'));
  });
  it('to where it all began, when one dialog led to another', async () => {
    render(<Page />);
    named('Straight').focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(await screen.findByRole('button', { name: 'On to the next' }));
    await screen.findByRole('dialog', { name: 'Second' });
    await userEvent.keyboard('{Escape}');
    await keyboardIsOn(named('Straight'));
  });
  it('to the list, when the thing itself is gone', async () => {
    render(<Page />);
    named('Remove me').focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(await screen.findByRole('button', { name: 'Really remove' }));
    await userEvent.keyboard('{Escape}');
    await keyboardIsOn(screen.getByRole('region', { name: 'List' }));
  });
  it('after a question too', async () => {
    render(<Page />);
    named('Straight').focus();
    const answer = askPerson({ title: 'Sure?', yes: 'Do it' });
    await screen.findByRole('dialog', { name: 'Sure?' });
    await userEvent.keyboard('{Escape}');
    expect(await answer).toBe('no');
    await keyboardIsOn(named('Straight'));
  });
  it('answers with Enter only where that was allowed', async () => {
    render(<Page />);
    const safe = askPerson({ title: 'Move it?', yes: 'Move it', enter: true });
    await screen.findByRole('dialog', { name: 'Move it?' });
    await userEvent.keyboard('{Enter}');
    expect(await safe).toBe('yes');
    const unsafe = askPerson({ title: 'Throw it away?', yes: 'Throw it away', danger: true });
    await screen.findByRole('dialog', { name: 'Throw it away?' });
    await userEvent.keyboard('{Enter}');
    expect(await unsafe).toBe('no');
  });
});

it('a button that waits stays in reach, and says that it waits', async () => {
  let pressed = 0;
  const page = (waits: string | false) => (
    <UiProvider>
      <Button waits={waits} onClick={() => pressed++}>
        Save note
      </Button>
    </UiProvider>
  );
  const { rerender } = render(page('Write a few words first'));
  const button = named('Save note');
  expect(button.getAttribute('aria-disabled')).toBe('true');
  await userEvent.tab();
  expect(document.activeElement).toBe(button);
  expect((await screen.findByRole('tooltip')).textContent).toContain('Write a few words first');
  // The one who made it decides what a press does: it goes to the empty field.
  await userEvent.keyboard('{Enter}');
  expect(pressed).toBe(1);
  rerender(page(false));
  expect(named('Save note')).toBe(button);
  expect(button.hasAttribute('aria-disabled')).toBe(false);
  expect(document.activeElement).toBe(button);
});

describe('a question', () => {
  it('that takes the place of another starts over, and answers the first with no', async () => {
    render(
      <UiProvider>
        <button type="button">Page</button>
      </UiProvider>,
    );
    named('Page').focus();
    const first = askPerson({ title: 'Save it?', yes: 'Save', enter: true });
    await keyboardIsOn(await screen.findByRole('button', { name: 'Save' }));
    const second = askPerson({ title: 'Remove it for good?', yes: 'Remove', danger: true });
    expect(await first).toBe('no');
    await screen.findByRole('dialog', { name: 'Remove it for good?' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    // Not on the button that was where "Save" had been.
    await keyboardIsOn(named('Cancel'));
    await userEvent.keyboard('{Escape}');
    expect(await second).toBe('no');
    await keyboardIsOn(named('Page'));
  });
});
