import { WritableSignal } from '@angular/core';
import { Inbox } from './inbox';
import { mount, row } from './testing/fixtures';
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

describe('Inbox duplicates', () => {
  const pair = (id: number, hidden?: true) => ({ a: row(id), b: row(id + 1), hidden });

  it('says when a pair is already hidden', async () => {
    const el = await mount(Inbox, { '/api/possible-duplicates': [pair(1, true), pair(3)] });
    const heads = [...el.querySelectorAll('.card-head span')].map((s) => s.textContent!.trim());
    expect(heads).toEqual(['Hidden as a duplicate, but the names differ, 0 days apart', expect.stringMatching(/^Differ by .*, 0 days apart$/)]);
  });
});
