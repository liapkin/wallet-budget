import { WritableSignal } from '@angular/core';
import { Inbox } from './inbox';
import { mount } from './testing/fixtures';
import { phone } from './ui/viewport';

describe('Inbox tabs', () => {
  const set = (v: boolean) => (phone as WritableSignal<boolean>).set(v);
  afterEach(() => set(false));
  const labels = (el: HTMLElement) => [...el.querySelectorAll('.seg button')].map((b) => b.textContent!.trim());

  it('uses short labels on phones', async () => {
    set(true);
    expect(labels(await mount(Inbox))).toEqual(['Duplicates 0', 'Cash 0', 'Unclassified 0']);
  });

  it('keeps the full labels on desktop', async () => {
    expect(labels(await mount(Inbox))).toEqual(['Possible duplicates (0)', 'Cash (0)', 'Unclassified (0)']);
  });
});
