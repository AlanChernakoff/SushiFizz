const test = require('node:test');
const assert = require('node:assert');
const { parseMoney } = require('../src/utils/money');
const dates = require('../src/utils/dateRange');

test('lee montos escritos a mano', () => {
  assert.strictEqual(parseMoney('24.500'), 24500);
  assert.strictEqual(parseMoney('$ 24.500,50'), 24500.5);
  assert.strictEqual(parseMoney('24500'), 24500);
  assert.strictEqual(parseMoney(''), null);
  assert.strictEqual(parseMoney('abc'), null);
  assert.strictEqual(parseMoney('-5'), null);
});

test('rangos de día y mes', () => {
  const d = dates.dayRange('2026-12-14');
  assert.ok(dates.inRange(new Date(2026, 11, 14, 23, 30), d));
  assert.ok(!dates.inRange(new Date(2026, 11, 15, 0, 0), d));
  const m = dates.monthRange('2026-02');
  assert.ok(dates.inRange(new Date(2026, 1, 28, 22), m));
  assert.ok(!dates.inRange(new Date(2026, 2, 1), m));
  assert.ok(!dates.isMonth('2026-13'));
  assert.ok(!dates.isDay('2026-1-5'));
});
