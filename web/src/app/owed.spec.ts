import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { fmt } from './format';
import { Owed } from './owed';
import { config, mount } from './testing/fixtures';

const debt = { id: 'a', person: 'Nikos', cents: 10_000, side: 'them', since: '2026-05-01' };
const mine = { id: 'b', person: 'Maria', cents: 5000, side: 'me', since: '2026-05-01' };
const status = [{ debt, leftCents: 6000, payments: [{ id: 1, day: '2026-06-01', cents: 4000 }] }, { debt: mine, leftCents: 0, payments: [{ id: 2, day: '2026-06-02', cents: 5000 }] }];
const cfg = { ...config(), owed: [debt, mine] };
const show = (rows: unknown[] = status) => mount(Owed, { '/api/owed': rows, '/api/config': cfg });
async function saved(): Promise<any> {
  const http = TestBed.inject(HttpTestingController);
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 0));
    for (const req of http.match(() => true)) {
      if (req.request.method === 'PUT') return req.request.body;
      req.flush(cfg as object);
    }
  }
}

describe('owed', () => {
  it('shows both sides with what is left', async () => {
    const [them, me] = [...(await show()).querySelectorAll('section')].map((s) => s.textContent!.replace(/\s+/g, ' '));
    expect(them).toContain(`Owed to you${fmt(6000)}`);
    expect(them).toContain(`last payment ${fmt(4000)}`);
    expect(me).toContain('Settled');
  });

  it('adds a debt, changing only owed', async () => {
    const form = (await show([])).querySelector('form')!;
    const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
    field('person').value = ' Eleni ';
    field('amount').value = '25,50';
    field('since').value = '2026-07-01';
    field('income').checked = true;
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(await saved()).toEqual({ ...cfg, owed: [debt, mine, { id: expect.any(String), person: 'Eleni', cents: 2550, side: 'them', since: '2026-07-01', income: true }] });
  });

  it('deletes a debt', async () => {
    (await show()).querySelector<HTMLButtonElement>('[aria-label="Delete Nikos"]')!.click();
    expect(await saved()).toEqual({ ...cfg, owed: [mine] });
  });
});
