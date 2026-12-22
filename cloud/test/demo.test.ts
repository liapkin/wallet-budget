import test from 'node:test';
import assert from 'node:assert/strict';
import { objectName } from '../src/demo.ts';

test('the header picks the object, else the cookie, else the owner', () => {
  const pick = (h: Record<string, string>) => objectName(new Headers(h));
  assert.equal(pick({}), 'owner');
  assert.equal(pick({ 'x-demo': '1' }), 'demo');
  assert.equal(pick({ 'x-demo': '0', cookie: 'demo=1' }), 'owner');
  assert.equal(pick({ cookie: 'demo=1' }), 'demo');
  assert.equal(pick({ cookie: 'CF_Authorization=x; demo=1' }), 'demo');
  assert.equal(pick({ 'x-demo': 'yes', cookie: 'demo=1' }), 'demo');
  for (const cookie of ['demo=0', 'demo=10', 'nodemo=1', 'demo=']) assert.equal(pick({ cookie }), 'owner', cookie);
});
