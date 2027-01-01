import { TestBed } from '@angular/core/testing';
import { DateTime } from './date-time';

it('stays open when its form scrolls and closes on a click elsewhere', () => {
  const fixture = TestBed.createComponent(DateTime);
  fixture.componentRef.setInput('value', '2026-01-05T12:00');
  const form = document.createElement('div');
  form.append(fixture.nativeElement);
  document.body.append(form);
  TestBed.tick();
  const calendar = () => form.querySelector('.cal');
  form.querySelector<HTMLButtonElement>('.datebtn')!.click();
  TestBed.tick();
  form.dispatchEvent(new Event('scroll'));
  TestBed.tick();
  expect(calendar()).not.toBeNull();
  form.click();
  TestBed.tick();
  expect(calendar()).toBeNull();
  form.remove();
});
