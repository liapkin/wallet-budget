import { TestBed } from '@angular/core/testing';
import { currency } from '../format';
import { SpendCalendar } from './calendar';

function render(month: string, days: number, day = days) {
  const f = TestBed.createComponent(SpendCalendar);
  const perDay = new Array<number>(days).fill(0);
  perDay[1] = 45914;
  perDay[2] = 1000;
  const set = (k: string, v: unknown) => f.componentRef.setInput(k, v);
  set('month', month);
  set('perDay', perDay);
  set('rows', [{ id: 1, day: 2, label: 'Flight', group: 'Travel', cents: -45914, core: false }]);
  set('day', day);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { f, el, cells: [...el.querySelectorAll<HTMLButtonElement>('button')] };
}

describe('spending calendar', () => {
  beforeEach(() => currency.set('USD'));
  afterEach(() => currency.set('EUR'));

  it.each([['2026-02', 28, '7'], ['2026-11', 30, '7'], ['2028-02', 29, '2'], ['2026-12', 31, '2']])('lays out %s', (month, days, column) => {
    const { cells } = render(month, days);
    expect(cells).toHaveLength(days);
    expect(cells[0]!.style.gridColumnStart).toBe(column);
  });

  it('labels totals, shades by share of the largest day and disables the future', () => {
    const { cells } = render('2026-12', 31, 22);
    expect(cells[1]!.getAttribute('aria-label')).toBe('Wed 2 December, $459.14');
    expect(cells[1]!.querySelector('small')!.textContent).toBe('$459');
    expect(cells[1]!.className).toContain('l4');
    expect(cells[2]!.className).toContain('l1');
    expect(cells[0]!.className).toContain('l0');
    expect(cells[21]!.disabled).toBe(false);
    expect(cells[22]!.disabled).toBe(true);
  });

  it('lists a selected day and closes on a second click', () => {
    const { f, el, cells } = render('2026-12', 31);
    cells[1]!.click();
    f.detectChanges();
    expect(el.querySelector('.detail')!.textContent).toContain('Flight');
    expect(el.querySelector('.detail')!.textContent).not.toContain('Includes core lines.');
    cells[1]!.click();
    f.detectChanges();
    expect(el.querySelector('.detail')).toBeNull();
  });
});
