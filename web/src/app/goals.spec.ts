import type { WritableSignal } from '@angular/core';
import { mount } from './testing/fixtures';
import { GoalsComponent } from './goals';
import { phone } from './ui/viewport';

describe('goals account lists', () => {
  afterEach(() => (phone as WritableSignal<boolean>).set(false));
  const lists = (el: HTMLElement) => [...el.querySelectorAll('details')];

  it('are closed on phones and name the selected accounts', async () => {
    (phone as WritableSignal<boolean>).set(true);
    const el = await mount(GoalsComponent);
    expect(lists(el)).toHaveLength(4);
    expect(lists(el).some((d) => d.open)).toBe(false);
    for (const d of lists(el)) expect(d.querySelector('summary span')!.textContent!.trim()).not.toBe('');
  });

  it('are always open on desktop', async () => {
    const el = await mount(GoalsComponent);
    expect(lists(el).every((d) => d.open)).toBe(true);
    expect(el.querySelector('summary span')).toBeNull();
    expect(el.querySelector('summary')!.getAttribute('tabindex')).toBe('-1');
  });
});
