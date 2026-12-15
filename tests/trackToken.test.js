const test = require('node:test');
const assert = require('node:assert');
const { sign, isValid } = require('../src/utils/trackToken');

test('link de seguimiento: el token firma el pedido y no sirve para otro', () => {
  const t = sign('ABC123', 's3cret');
  assert.strictEqual(t.length, 16);
  assert.ok(isValid('ABC123', t, 's3cret'));
  assert.ok(!isValid('ABC124', t, 's3cret'));
  assert.ok(!isValid('ABC123', t, 'otro-secreto'));
  assert.ok(!isValid('ABC123', 'x', 's3cret'));
  assert.ok(!isValid('ABC123', undefined, 's3cret'));
});
